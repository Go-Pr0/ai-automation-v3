/**
 * Interactive Menu - Arrow key navigation with Enter to select.
 * Designed for use inside tmux display-popup.
 */
import { createInterface } from "node:readline";

export interface MenuItem {
  key: string;
  label: string;
  description?: string;
}

const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";
const CLEAR_SCREEN = "\x1b[2J\x1b[H";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const RESET = "\x1b[0m";

export async function showMenu(
  title: string,
  items: MenuItem[],
): Promise<MenuItem | null> {
  return new Promise((resolve) => {
    let selectedIndex = 0;

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();

    const render = (): void => {
      process.stdout.write(CLEAR_SCREEN);
      process.stdout.write(`${BOLD}${title}${RESET}\n`);
      process.stdout.write(`${DIM}↑/↓ navigate, Enter select, Esc cancel${RESET}\n\n`);

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const isSelected = i === selectedIndex;
        const prefix = isSelected ? `${GREEN}▸${RESET}` : " ";
        const label = isSelected ? `${CYAN}${item.label}${RESET}` : item.label;
        const desc = item.description ? ` ${DIM}— ${item.description}${RESET}` : "";
        process.stdout.write(` ${prefix} ${label}${desc}\n`);
      }
    };

    process.stdout.write(HIDE_CURSOR);
    render();

    const cleanup = (): void => {
      process.stdout.write(SHOW_CURSOR);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
      }
      process.stdin.pause();
      process.stdin.removeListener("data", onKeypress);
    };

    const onKeypress = (data: Buffer): void => {
      const key = data.toString();

      if (key === "\x1b[A" || key === "k") {
        selectedIndex = (selectedIndex - 1 + items.length) % items.length;
        render();
        return;
      }

      if (key === "\x1b[B" || key === "j") {
        selectedIndex = (selectedIndex + 1) % items.length;
        render();
        return;
      }

      if (key === "\r" || key === "\n") {
        cleanup();
        process.stdout.write(CLEAR_SCREEN);
        resolve(items[selectedIndex]);
        return;
      }

      if (key === "\x1b" || key === "q") {
        cleanup();
        process.stdout.write(CLEAR_SCREEN);
        resolve(null);
        return;
      }

      if (key === "\x03") {
        cleanup();
        process.exit(0);
      }

      const num = parseInt(key, 10);
      if (!isNaN(num) && num >= 1 && num <= items.length) {
        selectedIndex = num - 1;
        render();
        setTimeout(() => {
          cleanup();
          process.stdout.write(CLEAR_SCREEN);
          resolve(items[selectedIndex]);
        }, 100);
        return;
      }
    };

    process.stdin.on("data", onKeypress);
  });
}

export async function promptInput(prompt: string): Promise<string | null> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(`${BOLD}${prompt}${RESET} `, (answer) => {
      rl.close();
      const trimmed = answer.trim();
      resolve(trimmed || null);
    });

    rl.on("close", () => {
      resolve(null);
    });
  });
}
