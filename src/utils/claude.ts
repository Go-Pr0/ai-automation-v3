import path from "node:path";
import crypto from "node:crypto";
import { CLAUDE_BIN, pipesDir, logsDir } from "../config.js";
import { writeText, ensureDir } from "./fs.js";
import { clog } from "./file-logger.js";

const PTY_WRAPPER = `#!/usr/bin/env python3
"""PTY wrapper — enables programmatic input to Claude via named pipe.

Messages use length-prefixed framing: "LEN:message\\n"
Buffers pipe messages until Claude is ready (detected by prompt pattern + settle time).

Text and Enter are sent as separate writes with a gap so Ink's React state
batching commits the input value before the submit handler fires.
"""
import sys, os, pty, tty, select, signal, termios, fcntl, time, traceback, re

STDIN = sys.stdin.fileno()
STDOUT = sys.stdout.fileno()
ENTER_DELAY = 0.10
READY_SETTLE_TIME = 1.0
STARTUP_TIMEOUT = 15.0
READY_PATTERN = re.compile(r'(>|Claude|\\$)')

log_fd = None

def log(msg):
    global log_fd
    if log_fd is None:
        return
    try:
        ts = time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime())
        os.write(log_fd, f"{ts} [pty-wrapper] {msg}\\n".encode())
    except OSError:
        pass

def set_winsize(master_fd):
    try:
        ws = fcntl.ioctl(STDIN, termios.TIOCGWINSZ, b'\\x00' * 8)
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, ws)
    except OSError:
        pass

def send_line(master_fd, text):
    os.write(master_fd, text.encode())
    time.sleep(ENTER_DELAY)
    os.write(master_fd, b'\\r')
    time.sleep(ENTER_DELAY)
    os.write(master_fd, b'\\r')

def read_framed_messages(pipe_buffer):
    """Parse length-prefixed frames from buffer: 'LEN:message\\n'
    Returns (messages, remaining_buffer)."""
    messages = []
    buf = pipe_buffer
    while buf:
        # Try to find a framed message: digits followed by colon
        colon_idx = buf.find(':')
        newline_idx = buf.find('\\n')

        # Check for length-prefixed frame
        if colon_idx > 0 and colon_idx <= 10:
            prefix = buf[:colon_idx]
            if prefix.isdigit():
                expected_len = int(prefix)
                payload_start = colon_idx + 1
                payload_end = payload_start + expected_len
                # Check if we have enough data (payload + trailing newline)
                if len(buf) >= payload_end:
                    message = buf[payload_start:payload_end]
                    messages.append(message)
                    # Skip past payload + optional trailing newline
                    rest_start = payload_end
                    if rest_start < len(buf) and buf[rest_start] == '\\n':
                        rest_start += 1
                    buf = buf[rest_start:]
                    continue
                else:
                    # Partial frame — wait for more data
                    break

        # Fallback: treat as plain text line (backward compat)
        if newline_idx >= 0:
            line = buf[:newline_idx]
            if line:
                messages.append(line)
            buf = buf[newline_idx + 1:]
        else:
            # No newline yet — partial data, keep in buffer
            break
    return messages, buf

def main():
    global log_fd
    pipe_path = prompt_file = log_path = None
    cmd = []
    args = sys.argv[1:]
    i = 0
    while i < len(args):
        if args[i] == '--pipe': pipe_path = args[i+1]; i += 2
        elif args[i] == '--prompt-file': prompt_file = args[i+1]; i += 2
        elif args[i] == '--log': log_path = args[i+1]; i += 2
        elif args[i] == '--': cmd = args[i+1:]; break
        else: i += 1
    if not pipe_path or not cmd:
        print("ERROR: pty-wrapper: missing --pipe or command", file=sys.stderr)
        sys.exit(1)

    # Open log file
    if log_path:
        try:
            os.makedirs(os.path.dirname(log_path), exist_ok=True)
            log_fd = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
        except OSError as e:
            print(f"WARNING: pty-wrapper: could not open log file {log_path}: {e}", file=sys.stderr)

    log(f"========== PTY WRAPPER START ==========")
    log(f"pipe_path={pipe_path}")
    log(f"prompt_file={prompt_file}")
    log(f"cmd={cmd}")
    log(f"pid={os.getpid()}")
    log(f"STDIN isatty={os.isatty(STDIN)}")
    log(f"STDOUT isatty={os.isatty(STDOUT)}")

    if prompt_file:
        try:
            with open(prompt_file) as f: prompt = f.read()
            cmd = cmd + ['--append-system-prompt', prompt]
            log(f"loaded prompt from {prompt_file}: {len(prompt)} chars")
            log(f"full command length: {sum(len(a) for a in cmd)} chars across {len(cmd)} args")
        except Exception as e:
            log(f"ERROR reading prompt file: {e}")
            traceback.print_exc()
            sys.exit(1)

    try: os.unlink(pipe_path)
    except FileNotFoundError: pass
    os.mkfifo(pipe_path)
    log(f"FIFO created at {pipe_path}")

    log(f"forking child process...")
    pid, master_fd = pty.fork()
    if pid == 0:
        log(f"child: execvp {cmd[0]} with {len(cmd)} args")
        try:
            os.execvp(cmd[0], cmd)
        except Exception as e:
            print(f"ERROR: pty-wrapper child: execvp failed: {e}", file=sys.stderr)
            sys.exit(1)
        sys.exit(1)

    log(f"parent: child pid={pid}, master_fd={master_fd}")

    set_winsize(master_fd)
    pipe_fd = os.open(pipe_path, os.O_RDWR | os.O_NONBLOCK)
    log(f"pipe_fd={pipe_fd} opened (RDWR|NONBLOCK)")

    def on_winch(s, f):
        set_winsize(master_fd)
        try: os.kill(pid, signal.SIGWINCH)
        except OSError: pass
    signal.signal(signal.SIGWINCH, on_winch)

    ready = False
    first_output_time = None
    prompt_detected_time = None
    buffered = []
    pipe_buffer = ""
    loop_count = 0
    exit_reason = "unknown"

    old = termios.tcgetattr(STDIN)
    log(f"entering main loop (raw mode)")
    try:
        tty.setraw(STDIN)
        while True:
            loop_count += 1
            try:
                readable, _, _ = select.select([master_fd, STDIN, pipe_fd], [], [], 0.2)
            except (InterruptedError, select.error):
                continue
            except (ValueError, OSError) as e:
                exit_reason = f"select error: {e}"
                log(f"select error, breaking: {e}")
                break

            if master_fd in readable:
                try:
                    data = os.read(master_fd, 4096)
                    if not data:
                        exit_reason = "master_fd EOF (child process exited)"
                        log(f"master_fd EOF — child process exited (loop #{loop_count})")
                        break
                    os.write(STDOUT, data)
                    try:
                        text = data.decode('utf-8', errors='replace').strip()
                        if text:
                            log(f"child output [{len(data)}b]: {text[:500]}")
                            # Check for prompt pattern indicating readiness
                            if not ready and prompt_detected_time is None and READY_PATTERN.search(text):
                                prompt_detected_time = time.monotonic()
                                log(f"prompt pattern detected, will be ready after {READY_SETTLE_TIME}s settle")
                    except Exception:
                        pass
                    if first_output_time is None:
                        first_output_time = time.monotonic()
                        log(f"first output received from child")
                except OSError as e:
                    exit_reason = f"master_fd read error: {e}"
                    log(f"master_fd read error: {e}")
                    break

            if STDIN in readable:
                try:
                    data = os.read(STDIN, 4096)
                    if not data:
                        exit_reason = "STDIN EOF"
                        log(f"STDIN EOF — breaking")
                        break
                    os.write(master_fd, data)
                except OSError as e:
                    exit_reason = f"STDIN error: {e}"
                    log(f"STDIN error: {e}")
                    break

            if pipe_fd in readable:
                try:
                    data = os.read(pipe_fd, 65536)
                    if data:
                        pipe_buffer += data.decode()
                        messages, pipe_buffer = read_framed_messages(pipe_buffer)
                        log(f"pipe: parsed {len(messages)} message(s), buffer remaining={len(pipe_buffer)}")
                        for msg in messages:
                            if not msg: continue
                            if ready:
                                send_line(master_fd, msg)
                                log(f"pipe: sent message to child: {msg[:100]}")
                            else:
                                buffered.append(msg)
                                log(f"pipe: buffered message (not ready): {msg[:100]}")
                except OSError as e:
                    log(f"pipe read error (non-fatal): {e}")

            # Readiness detection: pattern-based with settle time, timeout as fallback
            if not ready:
                now = time.monotonic()
                became_ready = False
                if prompt_detected_time is not None and now - prompt_detected_time >= READY_SETTLE_TIME:
                    became_ready = True
                    log(f"child ready: prompt pattern + {READY_SETTLE_TIME}s settle")
                elif first_output_time is not None and now - first_output_time >= STARTUP_TIMEOUT:
                    became_ready = True
                    log(f"child ready: startup timeout ({STARTUP_TIMEOUT}s) fallback")
                if became_ready:
                    ready = True
                    log(f"flushing {len(buffered)} buffered messages")
                    for msg in buffered:
                        send_line(master_fd, msg)
                        log(f"flushed buffered: {msg[:100]}")
                    buffered.clear()
    except Exception as e:
        exit_reason = f"exception: {e}"
        log(f"EXCEPTION in main loop: {e}")
        log(traceback.format_exc())
    finally:
        log(f"========== PTY WRAPPER EXIT ==========")
        log(f"exit_reason={exit_reason}")
        log(f"total loop iterations={loop_count}")
        log(f"ready={ready}, first_output_time={'set' if first_output_time else 'never'}")

        # Check child exit status
        try:
            wpid, wstatus = os.waitpid(pid, os.WNOHANG)
            if wpid:
                if os.WIFEXITED(wstatus):
                    log(f"child exited with code {os.WEXITSTATUS(wstatus)}")
                elif os.WIFSIGNALED(wstatus):
                    log(f"child killed by signal {os.WTERMSIG(wstatus)}")
                else:
                    log(f"child status: {wstatus}")
            else:
                log(f"child still running (pid={pid}), sending SIGTERM")
        except ChildProcessError:
            log(f"child already reaped")

        termios.tcsetattr(STDIN, termios.TCSAFLUSH, old)
        os.close(pipe_fd)
        os.close(master_fd)
        try: os.unlink(pipe_path)
        except OSError: pass
        try:
            os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)
        except OSError: pass

        if log_fd is not None:
            try: os.close(log_fd)
            except OSError: pass

if __name__ == '__main__': main()
`;

export async function ensurePtyWrapper(projectDir: string): Promise<string> {
  const scriptsDir = path.join(projectDir, ".ai", "scripts");
  await ensureDir(scriptsDir);
  const wrapperPath = path.join(scriptsDir, "pty-wrapper.py");

  // Only write if it doesn't exist (write once per conductor lifetime)
  try {
    await import("node:fs/promises").then(fs => fs.access(wrapperPath));
    clog("claude:ensurePtyWrapper", `PTY wrapper already exists at ${wrapperPath}`);
  } catch {
    await writeText(wrapperPath, PTY_WRAPPER);
    clog("claude:ensurePtyWrapper", `wrote PTY wrapper to ${wrapperPath}`);
  }

  return wrapperPath;
}

export interface LauncherOptions {
  name: string;
  promptFile: string;
  specsPath: string;
  projectDir: string;
  sessionId?: string;
  model?: string;
  forkFromSessionId?: string;
  resumeSessionId?: string;
  conductorEnv?: Record<string, string>;
}

function buildEnvExports(env: Record<string, string>): string[] {
  return Object.entries(env).map(([key, value]) => {
    const escaped = value.replace(/'/g, "'\\''");
    return `export ${key}='${escaped}'`;
  });
}

function buildFreshLauncherScript(
  wrapperPath: string,
  pipePath: string,
  promptFile: string,
  logFile: string,
  sessionId: string | undefined,
  model: string | undefined,
  conductorEnv: Record<string, string>,
): string {
  const sessionFlag = sessionId ? ` --session-id ${sessionId}` : "";
  const modelFlag = model ? ` --model ${model}` : "";
  return [
    "#!/usr/bin/env bash",
    'export PATH="$HOME/.local/bin:$PATH"',
    "export MCP_TIMEOUT=30000",
    ...buildEnvExports(conductorEnv),
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: starting fresh session" >> '${logFile}'`,
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: sessionId=${sessionId ?? "none"}" >> '${logFile}'`,
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: model=${model ?? "default"}" >> '${logFile}'`,
    `exec python3 '${wrapperPath}' \\`,
    `  --pipe '${pipePath}' \\`,
    `  --prompt-file '${promptFile}' \\`,
    `  --log '${logFile.replace("-launcher.log", "-pty.log")}' \\`,
    `  -- ${CLAUDE_BIN} --dangerously-skip-permissions${sessionFlag}${modelFlag}`,
  ].join("\n");
}

function buildForkLauncherScript(
  wrapperPath: string,
  pipePath: string,
  promptFile: string,
  logFile: string,
  parentSessionId: string,
  newSessionId: string,
  model: string | undefined,
  conductorEnv: Record<string, string>,
): string {
  const modelFlag = model ? ` --model ${model}` : "";
  return [
    "#!/usr/bin/env bash",
    'export PATH="$HOME/.local/bin:$PATH"',
    "export MCP_TIMEOUT=30000",
    ...buildEnvExports(conductorEnv),
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: forking from ${parentSessionId}" >> '${logFile}'`,
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: newSessionId=${newSessionId}" >> '${logFile}'`,
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: model=${model ?? "default"}" >> '${logFile}'`,
    `exec python3 '${wrapperPath}' \\`,
    `  --pipe '${pipePath}' \\`,
    `  --prompt-file '${promptFile}' \\`,
    `  --log '${logFile.replace("-launcher.log", "-pty.log")}' \\`,
    `  -- ${CLAUDE_BIN} --resume ${parentSessionId} --fork-session --session-id ${newSessionId} --dangerously-skip-permissions${modelFlag}`,
  ].join("\n");
}

function buildResumeLauncherScript(
  wrapperPath: string,
  pipePath: string,
  logFile: string,
  resumeSessionId: string,
  model: string | undefined,
  conductorEnv: Record<string, string>,
): string {
  const modelFlag = model ? ` --model ${model}` : "";
  return [
    "#!/usr/bin/env bash",
    'export PATH="$HOME/.local/bin:$PATH"',
    "export MCP_TIMEOUT=30000",
    ...buildEnvExports(conductorEnv),
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: resuming session ${resumeSessionId}" >> '${logFile}'`,
    `echo "[$(date -u +%Y-%m-%dT%H:%M:%S)] launcher: model=${model ?? "default"}" >> '${logFile}'`,
    `exec python3 '${wrapperPath}' \\`,
    `  --pipe '${pipePath}' \\`,
    `  --log '${logFile.replace("-launcher.log", "-pty.log")}' \\`,
    `  -- ${CLAUDE_BIN} --resume ${resumeSessionId} --dangerously-skip-permissions${modelFlag}`,
  ].join("\n");
}

export async function writeLauncher(
  options: LauncherOptions,
): Promise<{ command: string; pipePath: string }> {
  const { name, promptFile, specsPath, projectDir, sessionId, model, forkFromSessionId, resumeSessionId } = options;
  const wrapperPath = path.join(projectDir, ".ai", "scripts", "pty-wrapper.py");
  const pipePath = path.join(pipesDir(projectDir), `${name}.pipe`);
  const logFile = path.join(logsDir(projectDir), `${name}-launcher.log`);
  await ensureDir(pipesDir(projectDir));
  await ensureDir(logsDir(projectDir));

  const envVars = options.conductorEnv ?? {};
  const script = resumeSessionId
    ? buildResumeLauncherScript(wrapperPath, pipePath, logFile, resumeSessionId, model, envVars)
    : forkFromSessionId
      ? buildForkLauncherScript(wrapperPath, pipePath, promptFile, logFile, forkFromSessionId, sessionId ?? crypto.randomUUID(), model, envVars)
      : buildFreshLauncherScript(wrapperPath, pipePath, promptFile, logFile, sessionId, model, envVars);

  const scriptPath = path.join(specsPath, `${name}-launcher.sh`);
  await writeText(scriptPath, script);
  clog("claude:writeLauncher", `wrote launcher: ${scriptPath}`);
  return { command: `bash '${scriptPath}'`, pipePath };
}
