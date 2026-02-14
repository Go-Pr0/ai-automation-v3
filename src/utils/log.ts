const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const BLUE = "\x1b[34m";
const CYAN = "\x1b[36m";

function timestamp(): string {
  return new Date().toISOString().slice(11, 19);
}

export function info(message: string): void {
  console.log(`${DIM}[${timestamp()}]${RESET} ${BLUE}ℹ${RESET} ${message}`);
}

export function success(message: string): void {
  console.log(`${DIM}[${timestamp()}]${RESET} ${GREEN}✓${RESET} ${message}`);
}

export function warn(message: string): void {
  console.log(`${DIM}[${timestamp()}]${RESET} ${YELLOW}⚠${RESET} ${message}`);
}

export function error(message: string): void {
  console.error(`${DIM}[${timestamp()}]${RESET} ${RED}✗${RESET} ${message}`);
}

export function step(label: string, detail: string): void {
  console.log(`${DIM}[${timestamp()}]${RESET} ${CYAN}${BOLD}${label}${RESET} ${detail}`);
}

export function header(text: string): void {
  const line = "─".repeat(60);
  console.log(`\n${CYAN}${line}${RESET}`);
  console.log(`${CYAN}${BOLD}  ${text}${RESET}`);
  console.log(`${CYAN}${line}${RESET}\n`);
}

export function table(rows: [string, string][]): void {
  const maxKey = Math.max(...rows.map(([k]) => k.length));
  for (const [key, value] of rows) {
    console.log(`  ${DIM}${key.padEnd(maxKey)}${RESET}  ${value}`);
  }
}
