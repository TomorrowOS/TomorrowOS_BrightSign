/**
 * BrightSign platform layer for TomorrowOS player.
 * BrightSign storage/download/archive APIs via Node.js (nodejs_enabled)
 * and exposes device helpers via window.TomorrowPlatform.
 */
try {
(function () {
  const PLATFORM_ID = "brightsign";

  function setStaticBootStatus(message) {
    const el = document.getElementById("staticBootStatus");
    if (el) el.textContent = String(message || "");
  }

  setStaticBootStatus("Loading BrightSign platform...");

  function hasNode() {
    return typeof require === "function";
  }

  function getFs() {
    if (!hasNode()) return null;
    try {
      return require("fs");
    } catch (_) {
      return null;
    }
  }

  function getPath() {
    if (!hasNode()) return null;
    try {
      return require("path");
    } catch (_) {
      return null;
    }
  }

  function getStorageRoot() {
    const fs = getFs();
    if (!fs) return "/storage/sd";
    if (fs.existsSync("/storage/sd")) return "/storage/sd";
    if (fs.existsSync("/storage/flash")) return "/storage/flash";
    return "/storage/sd";
  }

  function normalizeRelPath(input) {
    return String(input || "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/\/+$/, "");
  }

  function toAbsPath(relPath) {
    const rel = normalizeRelPath(relPath);
    const root = getStorageRoot();
    if (!rel) return root;
    return `${root}/${rel}`;
  }

  function toRelativeStoragePath(absPath) {
    const root = getStorageRoot();
    const normalized = String(absPath || "").replace(/\\/g, "/");
    if (normalized.startsWith(root + "/")) {
      return normalized.slice(root.length + 1);
    }
    if (normalized.startsWith(root)) {
      return normalized.slice(root.length).replace(/^\/+/, "");
    }
    return normalizeRelPath(normalized);
  }

  function toFileUri(absPath) {
    const normalized = String(absPath || "").replace(/\\/g, "/");
    if (/^file:\/\//i.test(normalized)) return normalized;

    const storageMappings = [
      { prefix: "/storage/sd/", drive: "sd:" },
      { prefix: "/storage/flash/", drive: "flash:" },
      { prefix: "/storage/ssd/", drive: "ssd:" },
      { prefix: "/storage/usb1/", drive: "usb1:" }
    ];

    for (let i = 0; i < storageMappings.length; i += 1) {
      const mapping = storageMappings[i];
      if (normalized.startsWith(mapping.prefix)) {
        return `file:///${mapping.drive}/${normalized.slice(mapping.prefix.length)}`;
      }
      const root = mapping.prefix.slice(0, -1);
      if (normalized === root) {
        return `file:///${mapping.drive}/`;
      }
    }

    if (!normalized.startsWith("/")) {
      return `file:///sd:/${normalized}`;
    }

    return `file://${normalized}`;
  }

  function statLocalFile(relPath) {
    const fs = getFs();
    if (!fs) return null;
    const absPath = toAbsPath(relPath);
    try {
      if (!fs.existsSync(absPath)) return null;
      const stat = fs.statSync(absPath);
      return {
        absPath,
        size: stat.size,
        fileUri: toFileUri(absPath)
      };
    } catch (_) {
      return null;
    }
  }

  let messagePort = null;
  let messagePortReady = false;
  let nextVideoRequestId = 1;
  const pendingVideoRequests = {};
  const NATIVE_SCREENSHOT_REL = "tomorrowos-capture.jpg";

  function getMessagePort() {
    if (messagePortReady) return messagePort;
    messagePortReady = true;

    try {
      if (hasNode()) {
        const MessagePortClass = require("@brightsign/messageport");
        messagePort = new MessagePortClass();
      } else if (typeof BSMessagePort === "function") {
        messagePort = new BSMessagePort();
      }
    } catch (err) {
      console.error("[TomorrowOS][brightsign] messageport unavailable:", err);
      messagePort = null;
    }

    if (messagePort && typeof messagePort.addEventListener === "function") {
      const onMessage = (event) => handleBridgeResponse(event?.data || event);
      try { messagePort.addEventListener("bsmessage", onMessage); } catch (_) {}
      try { messagePort.addEventListener("message", onMessage); } catch (_) {}
    } else if (messagePort) {
      try {
        messagePort.onbsmessage = (event) => handleBridgeResponse(event?.data || event);
      } catch (_) {}
    }

    return messagePort;
  }

  function handleBridgeResponse(data) {
    if (!data || data.tomorrowos_video_response !== "1") return;
    const requestId = String(data.requestId || "");
    const pending = pendingVideoRequests[requestId];
    if (!pending) return;

    delete pendingVideoRequests[requestId];
    clearTimeout(pending.timeout);

    if (data.ok === true || data.ok === "true") {
      pending.resolve(data);
    } else {
      pending.reject(new Error(data.message || "roVideoPlayer command failed"));
    }
  }

  function toBrightScriptVideoPath(relPath) {
    const normalized = normalizeRelPath(relPath);
    if (/^sd:\//i.test(normalized)) return normalized;
    return `sd:/${normalized}`;
  }

  function postVideoCommand(action, payload = {}) {
    const port = getMessagePort();
    if (!port || typeof port.PostBSMessage !== "function") {
      return Promise.reject(new Error("BrightSign messageport unavailable for roVideoPlayer"));
    }

    const requestId = String(nextVideoRequestId++);
    const message = {
      tomorrowos_video_cmd: "1",
      requestId,
      action,
      ...payload
    };

    return new Promise((resolve, reject) => {
      try {
        port.PostBSMessage(message);
        resolve({ requestId, ok: true, message: "sent" });
      } catch (err) {
        reject(err);
      }
    });
  }

  function playRoVideoPlayer(relPath, options = {}) {
    const stat = statLocalFile(relPath);
    return postVideoCommand("play", {
      path: stat?.fileUri || toBrightScriptVideoPath(relPath),
      seekMs: Math.max(0, Number(options.seekMs) || 0),
      loop: options.loop === true,
      orientation: String(options.orientation || "landscape"),
      slot: options.slot === 1 ? 1 : 0,
      zIndex: Number.isFinite(options.zIndex) ? Math.max(1, Math.round(options.zIndex)) : 2,
      hideHtmlDelayMs: Number.isFinite(options.hideHtmlDelayMs)
        ? Math.max(0, Math.round(options.hideHtmlDelayMs))
        : 0
    });
  }

  function stopRoVideoPlayer(options = {}) {
    return postVideoCommand("stop", {
      stopAll: options.stopAll === true,
      showHtml: options.showHtml !== false
    }).catch((err) => {
      console.warn("[TomorrowOS][brightsign] roVideoPlayer stop failed:", err);
      return null;
    });
  }

  function delayMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function readLocalFileBase64(absPath) {
    const fs = getFs();
    if (!fs) throw new Error("Node fs unavailable");
    if (!fs.existsSync(absPath)) {
      throw new Error(`Screenshot file not found at ${absPath}`);
    }
    const stat = fs.statSync(absPath);
    if (!stat || stat.size <= 0) {
      throw new Error("Screenshot file is empty");
    }
    return fs.readFileSync(absPath).toString("base64");
  }

  function clearStaleScreenshotFile() {
    const fs = getFs();
    if (!fs) return;
    try {
      const absPath = toAbsPath(NATIVE_SCREENSHOT_REL);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch (_) {}
  }

  function getScreenshotReadPaths() {
    const rel = normalizeRelPath(NATIVE_SCREENSHOT_REL);
    const paths = [toAbsPath(rel)];
    const storageRoot = getStorageRoot().replace(/\/+$/, "");
    if (storageRoot) paths.push(`${storageRoot}/${rel}`);
    if (storageRoot !== "/storage/sd") paths.push(`/storage/sd/${rel}`);
    if (storageRoot !== "/storage/flash") paths.push(`/storage/flash/${rel}`);
    return [...new Set(paths)];
  }

  async function readScreenshotFileWithRetry(maxAttempts = 25, retryDelayMs = 200) {
    const paths = getScreenshotReadPaths();
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      for (const absPath of paths) {
        try {
          return { dataBase64: readLocalFileBase64(absPath), absPath };
        } catch (err) {
          lastError = err;
        }
      }
      await delayMs(retryDelayMs);
    }
    throw lastError || new Error("Failed to read screenshot file");
  }

  function buildScreenshotPayload(dataBase64, source, width, height) {
    return {
      mimeType: "image/jpeg",
      dataBase64,
      capturedAt: new Date().toISOString(),
      source,
      width: Number.isFinite(width) ? width : undefined,
      height: Number.isFinite(height) ? height : undefined
    };
  }

  async function captureDeviceScreenshot() {
    if (!hasNode()) {
      throw new Error("BrightSign Node runtime unavailable for screenshot");
    }

    clearStaleScreenshotFile();
    const rel = normalizeRelPath(NATIVE_SCREENSHOT_REL);
    const absPath = toAbsPath(rel);
    const fileName = `SD:/${rel}`;
    const destinationFileName = absPath.replace(/^\//, "");
    const width = Math.max(
      1,
      window.screen?.width || 0,
      window.innerWidth || 0,
      document.documentElement?.clientWidth || 0,
      1920
    );
    const height = Math.max(
      1,
      window.screen?.height || 0,
      window.innerHeight || 0,
      document.documentElement?.clientHeight || 0,
      1080
    );

    const ScreenshotClass = require("@brightsign/screenshot");
    const screenshot = new ScreenshotClass();
    const params = {
      fileName,
      destinationFileName,
      fileType: "JPEG",
      quality: 82,
      width,
      height
    };

    if (typeof screenshot.asyncCapture === "function") {
      await screenshot.asyncCapture(params);
    } else if (typeof screenshot.syncCapture === "function") {
      screenshot.syncCapture(params);
    } else {
      throw new Error("@brightsign/screenshot asyncCapture/syncCapture not available");
    }

    const { dataBase64 } = await readScreenshotFileWithRetry();
    return buildScreenshotPayload(dataBase64, "brightsign-screenshot", width, height);
  }

  function getBsDeviceInfo() {
    try {
      if (typeof BSDeviceInfo === "function") {
        return new BSDeviceInfo();
      }
    } catch (_) {}
    return null;
  }

  function getDeviceSerialNumber() {
    const info = getBsDeviceInfo();
    const serial = info?.deviceUniqueId;
    if (serial != null && String(serial).trim()) return String(serial).trim();
    return null;
  }

  function getDeviceInfo() {
    const info = getBsDeviceInfo();
    return {
      online: navigator.onLine,
      deviceId: info?.deviceUniqueId || null,
      model: info?.model || null,
      firmware: info?.version || info?.bootVersion || null,
      serialNumber: info?.deviceUniqueId || null
    };
  }

  function getBootUptimeSec() {
    const info = getBsDeviceInfo();
    const uptime = Number(info?.deviceUptime);
    if (Number.isFinite(uptime) && uptime >= 0) return uptime;
    return null;
  }

  function rebootDevice() {
    try {
      const SystemClass = require("@brightsign/system");
      const system = new SystemClass();
      if (system && typeof system.reboot === "function") {
        system.reboot();
        return true;
      }
    } catch (err) {
      console.error("[TomorrowOS][brightsign] reboot failed:", err);
    }
    return false;
  }

  /** Cached HDMI videooutput for on/off timer (power-save = screen off, player stays up). */
  let videoOutputInstance = null;

  function getVideoOutputConfiguration() {
    if (videoOutputInstance) return videoOutputInstance;
    if (!hasNode()) {
      throw new Error("BrightSign Node.js APIs unavailable");
    }
    const VideoOutputClass = require("@brightsign/videooutput");
    const candidates = ["HDMI-1", "hdmi", "HDMI-2", "HDMI-3", "HDMI-4"];
    let lastErr = null;
    for (let i = 0; i < candidates.length; i += 1) {
      try {
        videoOutputInstance = new VideoOutputClass(candidates[i]);
        return videoOutputInstance;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("BrightSign videooutput unavailable");
  }

  function canSetDisplayMute() {
    try {
      if (!hasNode()) return false;
      require("@brightsign/videooutput");
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Blank the attached display via HDMI power-save (no TMDS signal).
   * Player / Node / CMS WebSocket stay running — mirrors Tizen panel mute.
   */
  async function setDisplayMuted(muted) {
    const output = getVideoOutputConfiguration();
    if (typeof output.setPowerSaveMode !== "function") {
      throw new Error("BrightSign setPowerSaveMode not available");
    }
    await output.setPowerSaveMode(!!muted);
    return true;
  }

  function makeDirEntry(absPath, isDirectory) {
    const pathMod = getPath();
    const name = pathMod ? pathMod.basename(absPath) : absPath.split("/").pop();
    const fullPath = absPath.replace(/\\/g, "/");
    const relPath = toRelativeStoragePath(fullPath);

    return {
      isDirectory: !!isDirectory,
      name: name || "",
      fullPath: relPath,
      toURI() {
        return toFileUri(fullPath);
      },
      createDirectory(childName) {
        const fs = getFs();
        if (!fs) throw new Error("Node fs unavailable");
        const childAbs = `${fullPath}/${childName}`.replace(/\/+/g, "/");
        fs.mkdirSync(childAbs, { recursive: true });
      },
      listFiles(success, error) {
        const fs = getFs();
        if (!fs) {
          if (typeof error === "function") error(new Error("Node fs unavailable"));
          return;
        }
        try {
          const names = fs.readdirSync(fullPath);
          const children = names.map((entryName) => {
            const childAbs = `${fullPath}/${entryName}`.replace(/\/+/g, "/");
            const stat = fs.statSync(childAbs);
            return makeDirEntry(childAbs, stat.isDirectory());
          });
          if (typeof success === "function") success(children);
        } catch (err) {
          if (typeof error === "function") error(err);
        }
      }
    };
  }

  function filesystemResolve(pathInput, onsuccess, onerror, mode) {
    const fs = getFs();
    if (!fs) {
      if (typeof onerror === "function") onerror(new Error("Node fs unavailable"));
      return;
    }

    const absPath = toAbsPath(pathInput);
    try {
      if (fs.existsSync(absPath)) {
        const stat = fs.statSync(absPath);
        if (typeof onsuccess === "function") {
          onsuccess(makeDirEntry(absPath, stat.isDirectory()));
        }
        return;
      }

      if (mode === "rw") {
        fs.mkdirSync(absPath, { recursive: true });
        if (typeof onsuccess === "function") {
          onsuccess(makeDirEntry(absPath, true));
        }
        return;
      }

      if (typeof onerror === "function") onerror(new Error(`Path not found: ${pathInput}`));
    } catch (err) {
      if (typeof onerror === "function") onerror(err);
    }
  }

  function readUInt32LE(buffer, offset) {
    return (
      buffer[offset] |
      (buffer[offset + 1] << 8) |
      (buffer[offset + 2] << 16) |
      (buffer[offset + 3] << 24)
    ) >>> 0;
  }

  function extractZipArchive(zipPath, targetDir) {
    const fs = getFs();
    const zlib = hasNode() ? require("zlib") : null;
    if (!fs || !zlib) {
      return Promise.reject(new Error("Node fs/zlib unavailable for archive extract"));
    }

    const zipBuffer = fs.readFileSync(zipPath);
    const eocdSig = 0x06054b50;
    let eocdOffset = -1;
    for (let i = zipBuffer.length - 22; i >= 0; i -= 1) {
      if (readUInt32LE(zipBuffer, i) === eocdSig) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) {
      return Promise.reject(new Error("ZIP end of central directory not found"));
    }

    const centralDirOffset = readUInt32LE(zipBuffer, eocdOffset + 16);
    const totalEntries = readUInt32LE(zipBuffer, eocdOffset + 10);
    const localSig = 0x04034b50;
    const centralSig = 0x02014b50;

    fs.mkdirSync(targetDir, { recursive: true });

    let offset = centralDirOffset;
    for (let entryIndex = 0; entryIndex < totalEntries; entryIndex += 1) {
      if (readUInt32LE(zipBuffer, offset) !== centralSig) {
        return Promise.reject(new Error("Invalid ZIP central directory entry"));
      }

      const compression = readUInt32LE(zipBuffer, offset + 10);
      const compressedSize = readUInt32LE(zipBuffer, offset + 20);
      const fileNameLen = readUInt32LE(zipBuffer, offset + 28);
      const extraLen = readUInt32LE(zipBuffer, offset + 30);
      const commentLen = readUInt32LE(zipBuffer, offset + 32);
      const localHeaderOffset = readUInt32LE(zipBuffer, offset + 42);
      const fileName = zipBuffer
        .slice(offset + 46, offset + 46 + fileNameLen)
        .toString("utf8");

      offset += 46 + fileNameLen + extraLen + commentLen;

      if (!fileName || fileName.endsWith("/")) {
        const dirAbs = `${targetDir}/${fileName}`.replace(/\/+/g, "/");
        fs.mkdirSync(dirAbs, { recursive: true });
        continue;
      }

      if (readUInt32LE(zipBuffer, localHeaderOffset) !== localSig) {
        return Promise.reject(new Error(`Invalid ZIP local header for ${fileName}`));
      }

      const localNameLen = readUInt32LE(zipBuffer, localHeaderOffset + 26);
      const localExtraLen = readUInt32LE(zipBuffer, localHeaderOffset + 28);
      const dataOffset = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = zipBuffer.slice(dataOffset, dataOffset + compressedSize);

      let fileData;
      if (compression === 0) {
        fileData = compressed;
      } else if (compression === 8) {
        fileData = zlib.inflateRawSync(compressed);
      } else {
        return Promise.reject(new Error(`Unsupported ZIP compression for ${fileName}`));
      }

      const pathMod = getPath();
      const outAbs = `${targetDir}/${fileName}`.replace(/\/+/g, "/");
      const outDir = pathMod
        ? pathMod.dirname(outAbs)
        : outAbs.split("/").slice(0, -1).join("/");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(outAbs, fileData);
    }

    return Promise.resolve(targetDir);
  }

  function downloadWithNode(url, destinationRel, fileName, listener, downloadId) {
    const fs = getFs();
    const http = hasNode() ? require("http") : null;
    const https = hasNode() ? require("https") : null;
    if (!fs || (!http && !https)) {
      if (listener?.onfailed) {
        listener.onfailed(downloadId, { name: "NetworkError", message: "Node http/fs unavailable" });
      }
      return;
    }

    const stagingAbs = toAbsPath(destinationRel);
    fs.mkdirSync(stagingAbs, { recursive: true });
    const destAbs = `${stagingAbs}/${fileName}`.replace(/\/+/g, "/");

    const client = /^https:/i.test(url) ? https : http;

    const handleResponse = (response) => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        const nextUrl = response.headers.location.startsWith("http")
          ? response.headers.location
          : new URL(response.headers.location, url).href;
        client
          .get(nextUrl, handleResponse)
          .on("error", (err) => {
            if (listener?.onfailed) {
              listener.onfailed(downloadId, { name: "NetworkError", message: err.message });
            }
          });
        return;
      }

      if (status < 200 || status >= 300) {
        if (listener?.onfailed) {
          listener.onfailed(downloadId, {
            name: "HttpError",
            message: `HTTP ${status}`
          });
        }
        return;
      }

      const totalSize = Number(response.headers["content-length"] || 0);
      let receivedSize = 0;
      const fileStream = fs.createWriteStream(destAbs);

      response.on("data", (chunk) => {
        receivedSize += chunk.length;
        if (listener?.onprogress) {
          listener.onprogress(downloadId, receivedSize, totalSize || receivedSize);
        }
      });

      response.on("error", (err) => {
        try {
          fs.unlinkSync(destAbs);
        } catch (_) {}
        if (listener?.onfailed) {
          listener.onfailed(downloadId, { name: "NetworkError", message: err.message });
        }
      });

      fileStream.on("error", (err) => {
        if (listener?.onfailed) {
          listener.onfailed(downloadId, { name: "FileError", message: err.message });
        }
      });

      fileStream.on("finish", () => {
        try {
          const size = fs.statSync(destAbs).size;
          if (!size) {
            try {
              fs.unlinkSync(destAbs);
            } catch (_) {}
            if (listener?.onfailed) {
              listener.onfailed(downloadId, {
                name: "FileError",
                message: "Downloaded file is empty"
              });
            }
            return;
          }
        } catch (err) {
          if (listener?.onfailed) {
            listener.onfailed(downloadId, { name: "FileError", message: err.message });
          }
          return;
        }

        if (listener?.oncompleted) {
          listener.oncompleted(downloadId, toRelativeStoragePath(destAbs));
        }
      });

      response.pipe(fileStream);
    };

    client
      .get(url, handleResponse)
      .on("error", (err) => {
        if (listener?.onfailed) {
          listener.onfailed(downloadId, { name: "NetworkError", message: err.message });
        }
      });
  }

  let nextDownloadId = 1;
  const activeDownloadIds = {};

  function DownloadRequest(url, destination, fileName) {
    this.url = url;
    this.destination = destination;
    this.fileName = fileName;
  }

  window.TomorrowPlatform = {
    id: PLATFORM_ID,
    getStorageRoot,
    toAbsPath,
    toFileUri,
    statLocalFile,
    playRoVideoPlayer,
    stopRoVideoPlayer,
    captureDeviceScreenshot,
    getDeviceSerialNumber,
    getDeviceInfo,
    getBootUptimeSec,
    rebootDevice,
    canSetDisplayMute,
    setDisplayMuted,
    isRuntime() {
      return true;
    },
    DownloadRequest,
    filesystem: {
      resolve: filesystemResolve
    },
    download: {
      start(request, listener) {
        const id = String(nextDownloadId++);
        activeDownloadIds[id] = true;
        setTimeout(() => {
          downloadWithNode(request.url, request.destination, request.fileName, listener, id);
        }, 0);
        return id;
      },
      cancel(id) {
        delete activeDownloadIds[String(id)];
      }
    },
    archive: {
      open(pathInput, mode, onsuccess, onerror) {
        if (mode !== "r") {
          if (typeof onerror === "function") {
            onerror({ name: "NotSupported", message: "Only read mode supported" });
          }
          return;
        }

        const absPath = toAbsPath(pathInput);
        const archive = {
          extractAll(targetDir, onExtractSuccess, onExtractError) {
            extractZipArchive(absPath, toAbsPath(targetDir))
              .then(() => {
                if (typeof onExtractSuccess === "function") onExtractSuccess();
              })
              .catch((err) => {
                if (typeof onExtractError === "function") {
                  onExtractError({ name: "ExtractError", message: err.message });
                }
              });
          },
          close() {}
        };

        if (typeof onsuccess === "function") {
          setTimeout(() => onsuccess(archive), 0);
        }
      }
    }
  };

  console.log("[TomorrowOS] BrightSign platform layer ready", {
    storageRoot: getStorageRoot(),
    node: hasNode(),
    deviceInfo: !!getBsDeviceInfo()
  });

  setStaticBootStatus("Platform ready. Loading app...");

  if (!hasNode()) {
    setStaticBootStatus("Node.js not enabled — check autorun.brs");
    const showErr = window.__tomorrowShowBootError;
    if (typeof showErr === "function") {
      showErr(
        "Node.js is not enabled. autorun.brs must set nodejs_enabled:true and brightsign_js_objects_enabled:true."
      );
    }
  }
})();

} catch (bootErr) {
  console.error("[TomorrowOS] platform-brightsign failed:", bootErr);
  const showErr = window.__tomorrowShowBootError;
  if (typeof showErr === "function") {
    showErr("Platform init failed: " + (bootErr && bootErr.message ? bootErr.message : bootErr));
  }
}
