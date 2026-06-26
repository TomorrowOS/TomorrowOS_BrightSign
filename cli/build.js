import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const CORE_DIR = path.join(ROOT, "core");
const BUILD_DIR = path.join(ROOT, "build", "brightsign");

function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`Source folder does not exist: ${src}`);
  }

  fs.mkdirSync(dest, { recursive: true });

  for (const file of fs.readdirSync(src)) {
    const srcPath = path.join(src, file);
    const destPath = path.join(dest, file);

    if (fs.lstatSync(srcPath).isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function buildBrightSign() {
  console.log("Building BrightSign package...");

  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  fs.mkdirSync(BUILD_DIR, { recursive: true });

  copyDir(CORE_DIR, BUILD_DIR);
  fs.copyFileSync(path.join(ROOT, "autorun.brs"), path.join(BUILD_DIR, "autorun.brs"));

  console.log(`Build complete: ${BUILD_DIR}`);
  console.log("Copy build/brightsign/* to the SD card root, then reboot the player.");
}

buildBrightSign();
