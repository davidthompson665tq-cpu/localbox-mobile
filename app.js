/* LocalBox Mobile PWA — 100% Client-Side Offline Toolbox */
(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const state = {
    images: [],
    pdfMerge: [],
    pdfSplitFile: null,
    pdfSplitPages: 0,
    img2pdf: [],
    xlsMerge: [],
    xlsSplitFile: null,
    xlsSplitWb: null,
    dedupFiles: [],
    dedupUnique: [],
    renameFiles: [],
    ocrFiles: [],
    subFile: null,
    subRaw: "",
    vcFile: null,
    vfFile: null,
    deferredInstall: null,
  };

  // ---------------- Utilities ----------------

  function toast(msg) {
    const old = document.querySelector(".toast");
    if (old) old.remove();
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return i === 0 ? `${n} B` : `${n.toFixed(2)} ${units[i]}`;
  }

  function stemOf(name) {
    const i = name.lastIndexOf(".");
    return i > 0 ? name.slice(0, i) : name;
  }

  function extOf(name) {
    const i = name.lastIndexOf(".");
    return i > 0 ? name.slice(i) : "";
  }

  function safeName(s) {
    return String(s || "file").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "file";
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1500);
  }

  function setProgress(prefix, show, pct = 0, msg = "") {
    const box = $(`#${prefix}-prog`);
    if (!box) return;
    box.classList.toggle("show", show);
    if (show) {
      $(`#${prefix}-prog-bar`).style.width = `${Math.max(2, Math.min(100, pct))}%`;
      $(`#${prefix}-prog-pct`).textContent = `${Math.round(pct)}%`;
      if (msg) $(`#${prefix}-prog-msg`).textContent = msg;
    }
  }

  function showResult(id, summary, blob, filename) {
    const el = $(`#${id}`);
    el.classList.add("show");
    el.innerHTML = `<div><strong>✓ ${esc(summary)}</strong></div>`;
    if (blob && filename) {
      const btn = document.createElement("button");
      btn.className = "btn btn-success btn-sm";
      btn.textContent = `⬇️ 再次下载 ${filename}`;
      btn.addEventListener("click", () => triggerDownload(blob, filename));
      el.appendChild(btn);
      triggerDownload(blob, filename);
    }
  }

  // ---------------- Theme, Tabs & PWA ----------------

  function initShell() {
    const saved = localStorage.getItem("lb_mobile_theme") || "light";
    document.documentElement.setAttribute("data-theme", saved);
    $("#btn-theme").textContent = saved === "dark" ? "☀️" : "🌙";
    $("#btn-theme").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem("lb_mobile_theme", next);
      $("#btn-theme").textContent = next === "dark" ? "☀️" : "🌙";
    });

    $$("#module-tabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mod = btn.dataset.mod;
        $$("#module-tabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        $$(".module").forEach((m) => m.classList.toggle("active", m.id === `mod-${mod}`));
      });
    });

    $$(".seg-control").forEach((ctrl) => {
      ctrl.querySelectorAll(".seg-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = btn.dataset.target;
          ctrl.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
          const mod = ctrl.closest(".module");
          mod.querySelectorAll(".subview").forEach((sv) => sv.classList.toggle("active", sv.id === `sub-${target}`));
        });
      });
    });

    // Offline indicator
    const syncNet = () => {
      $("#offline-status").textContent = navigator.onLine ? "● 本地离线就绪" : "● 已断网 · 离线运行中";
    };
    window.addEventListener("online", syncNet);
    window.addEventListener("offline", syncNet);
    syncNet();

    // Service Worker registration
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    // PWA Install Prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstall = e;
      $("#btn-install").style.display = "inline-flex";
    });
    $("#btn-install").addEventListener("click", async () => {
      if (!state.deferredInstall) return;
      state.deferredInstall.prompt();
      await state.deferredInstall.userChoice;
      state.deferredInstall = null;
      $("#btn-install").style.display = "none";
    });
  }

  // ---------------- 1. IMAGE MODULE ----------------

  function renderFileList(elId, countId, files, onRemove, onMove = null) {
    $(`#${countId}`).textContent = String(files.length);
    const el = $(`#${elId}`);
    if (!files.length) {
      el.className = "file-list empty";
      el.textContent = "暂未选择文件";
      return;
    }
    el.className = "file-list";
    el.innerHTML = files
      .map(
        (f, i) => `
      <div class="file-row">
        <div class="file-info">
          <div class="file-name">${i + 1}. ${esc(f.name)}</div>
          <div class="file-sub">${fmtBytes(f.size)}</div>
        </div>
        <div class="row-btns">
          ${onMove ? `<button class="mini-btn" data-up="${i}">↑</button><button class="mini-btn" data-dn="${i}">↓</button>` : ""}
          <button class="mini-btn del" data-del="${i}">✕</button>
        </div>
      </div>`
      )
      .join("");
    el.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => onRemove(Number(b.dataset.del))));
    if (onMove) {
      el.querySelectorAll("[data-up]").forEach((b) => b.addEventListener("click", () => onMove(Number(b.dataset.up), -1)));
      el.querySelectorAll("[data-dn]").forEach((b) => b.addEventListener("click", () => onMove(Number(b.dataset.dn), 1)));
    }
  }

  function loadImageBitmap(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`无法解析图片：${file.name}`));
      };
      img.src = url;
    });
  }

  function initImageModule() {
    const sync = () =>
      renderFileList("img-list", "img-count", state.images, (i) => {
        state.images.splice(i, 1);
        sync();
      });

    $("#img-input").addEventListener("change", (e) => {
      state.images.push(...Array.from(e.target.files || []));
      e.target.value = "";
      sync();
    });
    $("#img-clear").addEventListener("click", () => {
      state.images = [];
      sync();
    });

    $("#img-q").addEventListener("input", (e) => ($("#img-q-val").textContent = `${e.target.value}%`));
    $("#img-wm-op").addEventListener("input", (e) => ($("#img-wm-op-val").textContent = `${e.target.value}%`));
    $("#img-wm-on").addEventListener("change", (e) => ($("#img-wm-box").style.display = e.target.checked ? "block" : "none"));
    $("#img-resize").addEventListener("change", (e) => {
      const v = e.target.value;
      $("#img-size-val-wrap").style.display = v === "none" ? "none" : "flex";
      $("#img-size-label").textContent = v === "percent" ? "缩放比例 (%)" : v === "max_edge" ? "最长边上限 (px)" : "目标宽度 (px)";
      if (v === "percent") $("#img-size-val").value = "60";
      else if (Number($("#img-size-val").value) <= 100) $("#img-size-val").value = "1600";
    });

    $("#img-run").addEventListener("click", async () => {
      if (!state.images.length) return toast("请先选择图片");
      const mime = $("#img-fmt").value;
      const ext = mime === "image/webp" ? ".webp" : mime === "image/png" ? ".png" : ".jpg";
      const quality = Number($("#img-q").value) / 100;
      const mode = $("#img-resize").value;
      const sval = Math.max(10, Number($("#img-size-val").value) || 1600);
      const wmOn = $("#img-wm-on").checked;
      const wmText = $("#img-wm-text").value.trim();
      const wmPos = $("#img-wm-pos").value;
      const wmOp = Number($("#img-wm-op").value) / 100;

      const zip = new JSZip();
      let beforeTotal = 0;
      let afterTotal = 0;
      let singleBlob = null;
      let singleName = "";

      setProgress("img", true, 5, "开始处理图片...");
      try {
        for (let i = 0; i < state.images.length; i++) {
          const f = state.images[i];
          beforeTotal += f.size;
          setProgress("img", true, ((i + 0.5) / state.images.length) * 95, `处理中 (${i + 1}/${state.images.length})：${f.name}`);

          const img = await loadImageBitmap(f);
          let w = img.naturalWidth;
          let h = img.naturalHeight;

          if (mode === "max_edge" && Math.max(w, h) > sval) {
            const r = sval / Math.max(w, h);
            w = Math.round(w * r);
            h = Math.round(h * r);
          } else if (mode === "width" && w > sval) {
            const r = sval / w;
            w = sval;
            h = Math.round(h * r);
          } else if (mode === "percent") {
            const r = Math.min(3, sval / 100);
            w = Math.max(1, Math.round(w * r));
            h = Math.max(1, Math.round(h * r));
          }

          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (mime === "image/jpeg") {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
          }
          ctx.drawImage(img, 0, 0, w, h);

          if (wmOn && wmText) {
            const fontSize = Math.max(16, Math.round(Math.min(w, h) * 0.045));
            ctx.save();
            ctx.font = `600 ${fontSize}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
            ctx.fillStyle = `rgba(255,255,255,${wmOp})`;
            ctx.shadowColor = `rgba(0,0,0,${wmOp * 0.6})`;
            ctx.shadowBlur = 4;
            ctx.shadowOffsetX = 1;
            ctx.shadowOffsetY = 1;

            if (wmPos === "tile") {
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              const stepX = Math.max(ctx.measureText(wmText).width + 80, w / 3);
              const stepY = Math.max(fontSize * 4.5, h / 4);
              for (let y = -h * 0.2; y < h * 1.2; y += stepY) {
                for (let x = -w * 0.2; x < w * 1.2; x += stepX) {
                  ctx.save();
                  ctx.translate(x, y);
                  ctx.rotate(-Math.PI / 6);
                  ctx.fillText(wmText, 0, 0);
                  ctx.restore();
                }
              }
            } else {
              const pad = Math.max(14, Math.round(fontSize * 0.8));
              ctx.textBaseline = "bottom";
              if (wmPos === "br") {
                ctx.textAlign = "right";
                ctx.fillText(wmText, w - pad, h - pad);
              } else if (wmPos === "bl") {
                ctx.textAlign = "left";
                ctx.fillText(wmText, pad, h - pad);
              } else {
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(wmText, w / 2, h / 2);
              }
            }
            ctx.restore();
          }

          const blob = await new Promise((res) => canvas.toBlob(res, mime, quality));
          afterTotal += blob.size;
          const outName = `${safeName(stemOf(f.name))}_${i + 1}${ext}`;
          singleBlob = blob;
          singleName = outName;
          zip.file(outName, blob);
        }

        const saved = beforeTotal > 0 ? ((1 - afterTotal / beforeTotal) * 100).toFixed(1) : "0";
        const summary = `已处理 ${state.images.length} 张，${fmtBytes(beforeTotal)} → ${fmtBytes(afterTotal)}（节省 ${saved}%）`;
        setProgress("img", true, 100, "已完成！");
        if (state.images.length === 1) {
          showResult("img-result", summary, singleBlob, singleName);
        } else {
          const zipBlob = await zip.generateAsync({ type: "blob" });
          showResult("img-result", summary, zipBlob, "LocalBox_图片处理结果.zip");
        }
      } catch (err) {
        toast("处理出错：" + err.message);
      }
    });
  }

  // ---------------- 2. PDF MODULE ----------------

  function parseRanges(str, maxPages) {
    const out = [];
    const parts = (str || "").split(/[,，;；\s]+/).filter(Boolean);
    for (const p of parts) {
      let a, b;
      if (p.includes("-")) {
        const [s, e] = p.split("-");
        a = parseInt(s, 10);
        b = e ? parseInt(e, 10) : maxPages;
      } else {
        a = b = parseInt(p, 10);
      }
      if (isNaN(a) || isNaN(b)) continue;
      if (a > b) [a, b] = [b, a];
      a = Math.max(1, Math.min(maxPages, a));
      b = Math.max(1, Math.min(maxPages, b));
      out.push([a - 1, b - 1]);
    }
    return out;
  }

  function initPdfModule() {
    const { PDFDocument } = window.PDFLib;

    // Merge
    const syncMerge = () =>
      renderFileList(
        "pm-list",
        "pm-count",
        state.pdfMerge,
        (i) => {
          state.pdfMerge.splice(i, 1);
          syncMerge();
        },
        (i, dir) => {
          const j = i + dir;
          if (j < 0 || j >= state.pdfMerge.length) return;
          [state.pdfMerge[i], state.pdfMerge[j]] = [state.pdfMerge[j], state.pdfMerge[i]];
          syncMerge();
        }
      );

    $("#pm-input").addEventListener("change", (e) => {
      state.pdfMerge.push(...Array.from(e.target.files || []));
      e.target.value = "";
      syncMerge();
    });
    $("#pm-clear").addEventListener("click", () => {
      state.pdfMerge = [];
      syncMerge();
    });
    $("#pm-run").addEventListener("click", async () => {
      if (state.pdfMerge.length < 2) return toast("请至少选择 2 个 PDF 文件");
      try {
        const merged = await PDFDocument.create();
        for (const f of state.pdfMerge) {
          const src = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
          const pages = await merged.copyPages(src, src.getPageIndices());
          pages.forEach((p) => merged.addPage(p));
        }
        const bytes = await merged.save({ useObjectStreams: true });
        let outName = ($("#pm-name").value.trim() || "合并结果.pdf");
        if (!outName.toLowerCase().endsWith(".pdf")) outName += ".pdf";
        showResult("pm-result", `已合并 ${state.pdfMerge.length} 个 PDF（共 ${merged.getPageCount()} 页，${fmtBytes(bytes.length)}）`, new Blob([bytes], { type: "application/pdf" }), outName);
      } catch (err) {
        toast("合并失败：" + err.message);
      }
    });

    // Split
    $("#ps-input").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.pdfSplitFile = f;
      $("#ps-file-label").textContent = f.name;
      try {
        const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
        state.pdfSplitPages = doc.getPageCount();
        $("#ps-file-meta").textContent = `共 ${state.pdfSplitPages} 页 · ${fmtBytes(f.size)}`;
      } catch (err) {
        toast("读取 PDF 失败：" + err.message);
      }
    });
    $("#ps-mode").addEventListener("change", (e) => {
      const m = e.target.value;
      $("#ps-ranges-wrap").style.display = ["extract", "ranges"].includes(m) ? "flex" : "none";
      $("#ps-chunk-wrap").style.display = m === "chunk" ? "flex" : "none";
    });
    $("#ps-run").addEventListener("click", async () => {
      if (!state.pdfSplitFile) return toast("请先选择 PDF 文件");
      try {
        const src = await PDFDocument.load(await state.pdfSplitFile.arrayBuffer(), { ignoreEncryption: true });
        const total = src.getPageCount();
        const mode = $("#ps-mode").value;
        const base = safeName(stemOf(state.pdfSplitFile.name));

        let groups = [];
        if (mode === "per_page") {
          for (let i = 0; i < total; i++) groups.push([i, i]);
        } else if (mode === "chunk") {
          const step = Math.max(1, parseInt($("#ps-chunk").value, 10) || 1);
          for (let i = 0; i < total; i += step) groups.push([i, Math.min(i + step - 1, total - 1)]);
        } else {
          groups = parseRanges($("#ps-ranges").value, total);
          if (!groups.length) return toast("请输入有效页码，如：1-3, 5");
        }

        if (mode === "extract") {
          const out = await PDFDocument.create();
          const indices = [];
          groups.forEach(([s, e]) => {
            for (let i = s; i <= e; i++) indices.push(i);
          });
          const copied = await out.copyPages(src, indices);
          copied.forEach((p) => out.addPage(p));
          const bytes = await out.save({ useObjectStreams: true });
          showResult("ps-result", `已提取 ${indices.length} 页`, new Blob([bytes], { type: "application/pdf" }), `${base}_提取页.pdf`);
        } else {
          const zip = new JSZip();
          for (let g = 0; g < groups.length; g++) {
            const [s, e] = groups[g];
            const out = await PDFDocument.create();
            const idxs = [];
            for (let i = s; i <= e; i++) idxs.push(i);
            const copied = await out.copyPages(src, idxs);
            copied.forEach((p) => out.addPage(p));
            const bytes = await out.save({ useObjectStreams: true });
            const label = s === e ? `p${s + 1}` : `p${s + 1}-${e + 1}`;
            zip.file(`${base}_${label}.pdf`, bytes);
          }
          const zblob = await zip.generateAsync({ type: "blob" });
          showResult("ps-result", `已拆分为 ${groups.length} 份 PDF`, zblob, `${base}_拆分结果.zip`);
        }
      } catch (err) {
        toast("拆分失败：" + err.message);
      }
    });

    // Images to PDF
    const syncI2P = () =>
      renderFileList(
        "i2p-list",
        "i2p-count",
        state.img2pdf,
        (i) => {
          state.img2pdf.splice(i, 1);
          syncI2P();
        },
        (i, dir) => {
          const j = i + dir;
          if (j < 0 || j >= state.img2pdf.length) return;
          [state.img2pdf[i], state.img2pdf[j]] = [state.img2pdf[j], state.img2pdf[i]];
          syncI2P();
        }
      );
    $("#i2p-input").addEventListener("change", (e) => {
      state.img2pdf.push(...Array.from(e.target.files || []));
      e.target.value = "";
      syncI2P();
    });
    $("#i2p-clear").addEventListener("click", () => {
      state.img2pdf = [];
      syncI2P();
    });
    $("#i2p-run").addEventListener("click", async () => {
      if (!state.img2pdf.length) return toast("请先选择图片");
      try {
        const pdfDoc = await PDFDocument.create();
        const mode = $("#i2p-page").value;
        for (const f of state.img2pdf) {
          // Normalize any image (WebP/HEIC/PNG/JPG) via Canvas -> JPEG bytes
          const img = await loadImageBitmap(f);
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0);
          const jpgBlob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
          const embedded = await pdfDoc.embedJpg(await jpgBlob.arrayBuffer());

          if (mode === "a4") {
            const page = pdfDoc.addPage([595.28, 841.89]);
            const margin = 24;
            const maxW = 595.28 - margin * 2;
            const maxH = 841.89 - margin * 2;
            const scale = Math.min(maxW / embedded.width, maxH / embedded.height);
            const dw = embedded.width * scale;
            const dh = embedded.height * scale;
            page.drawImage(embedded, { x: (595.28 - dw) / 2, y: (841.89 - dh) / 2, width: dw, height: dh });
          } else {
            const page = pdfDoc.addPage([embedded.width, embedded.height]);
            page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
          }
        }
        const bytes = await pdfDoc.save();
        showResult("i2p-result", `已将 ${state.img2pdf.length} 张图片合成为 PDF（${fmtBytes(bytes.length)}）`, new Blob([bytes], { type: "application/pdf" }), "图片合成.pdf");
      } catch (err) {
        toast("生成 PDF 失败：" + err.message);
      }
    });
  }

  // ---------------- 3. EXCEL MODULE ----------------

  async function readWorkbook(file) {
    const buf = await file.arrayBuffer();
    if (file.name.toLowerCase().endsWith(".csv")) {
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      } catch (_) {
        text = new TextDecoder("gb18030").decode(buf);
      }
      return XLSX.read(text, { type: "string" });
    }
    return XLSX.read(buf, { type: "array" });
  }

  function initExcelModule() {
    const syncXM = () =>
      renderFileList("xm-list", "xm-count", state.xlsMerge, (i) => {
        state.xlsMerge.splice(i, 1);
        syncXM();
      });
    $("#xm-input").addEventListener("change", (e) => {
      state.xlsMerge.push(...Array.from(e.target.files || []));
      e.target.value = "";
      syncXM();
    });
    $("#xm-clear").addEventListener("click", () => {
      state.xlsMerge = [];
      syncXM();
    });

    $("#xm-run").addEventListener("click", async () => {
      if (state.xlsMerge.length < 2) return toast("请至少选择 2 个表格文件");
      try {
        const mode = $("#xm-mode").value;
        const addSrc = $("#xm-src").checked;
        const dedup = $("#xm-dedup").checked;
        const outWb = XLSX.utils.book_new();

        if (mode === "sheets") {
          const used = new Set();
          for (let i = 0; i < state.xlsMerge.length; i++) {
            const f = state.xlsMerge[i];
            const wb = await readWorkbook(f);
            const ws = wb.Sheets[wb.SheetNames[0]];
            let name = safeName(stemOf(f.name)).slice(0, 28) || `Sheet${i + 1}`;
            let n = 1;
            while (used.has(name.toLowerCase())) {
              name = `${name.slice(0, 24)}_${n++}`;
            }
            used.add(name.toLowerCase());
            XLSX.utils.book_append_sheet(outWb, ws, name);
          }
          const arr = XLSX.write(outWb, { bookType: "xlsx", type: "array" });
          showResult("xm-result", `已合并 ${state.xlsMerge.length} 个文件为多 Sheet 工作簿`, new Blob([arr]), "合并汇总_多表.xlsx");
          return;
        }

        let allRows = [];
        for (const f of state.xlsMerge) {
          const wb = await readWorkbook(f);
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(ws, { defval: "" });
          for (const r of rows) {
            allRows.push(addSrc ? { _来源文件: f.name, ...r } : r);
          }
        }
        const before = allRows.length;
        if (dedup) {
          const seen = new Set();
          allRows = allRows.filter((r) => {
            const copy = { ...r };
            delete copy._来源文件;
            const k = JSON.stringify(copy);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
        }
        const wsOut = XLSX.utils.json_to_sheet(allRows);
        XLSX.utils.book_append_sheet(outWb, wsOut, "合并数据");
        const arr = XLSX.write(outWb, { bookType: "xlsx", type: "array" });
        const note = dedup ? `（去重 ${before - allRows.length} 行）` : "";
        showResult("xm-result", `已合并 ${state.xlsMerge.length} 个表格，共 ${allRows.length} 行${note}`, new Blob([arr]), "合并汇总.xlsx");
      } catch (err) {
        toast("合并失败：" + err.message);
      }
    });

    // Split
    const updateCols = () => {
      const wb = state.xlsSplitWb;
      if (!wb) return;
      const sh = $("#xs-sheet").value;
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1 });
      const headers = (rows[0] || []).map((h, idx) => String(h || `列${idx + 1}`));
      $("#xs-col").innerHTML = headers.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join("");
    };

    $("#xs-input").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.xlsSplitFile = f;
      $("#xs-file-label").textContent = f.name;
      try {
        const wb = await readWorkbook(f);
        state.xlsSplitWb = wb;
        $("#xs-sheet").innerHTML = wb.SheetNames.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
        updateCols();
        $("#xs-file-meta").textContent = `${fmtBytes(f.size)} · ${wb.SheetNames.length} 个工作表`;
      } catch (err) {
        toast("解析表格失败：" + err.message);
      }
    });
    $("#xs-sheet").addEventListener("change", updateCols);
    $("#xs-mode").addEventListener("change", (e) => {
      const m = e.target.value;
      $("#xs-sheet-col-grid").style.display = m === "by_sheet" ? "none" : "grid";
      $("#xs-col-wrap").style.display = m === "by_col" ? "flex" : "none";
      $("#xs-rows-wrap").style.display = m === "by_rows" ? "flex" : "none";
    });

    $("#xs-run").addEventListener("click", async () => {
      if (!state.xlsSplitWb) return toast("请先选择表格文件");
      const mode = $("#xs-mode").value;
      const base = safeName(stemOf(state.xlsSplitFile.name));
      const zip = new JSZip();
      let count = 0;

      if (mode === "by_sheet") {
        for (const sh of state.xlsSplitWb.SheetNames) {
          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, state.xlsSplitWb.Sheets[sh], sh.slice(0, 31));
          zip.file(`${base}_${safeName(sh)}.xlsx`, XLSX.write(wb, { bookType: "xlsx", type: "array" }));
          count++;
        }
      } else {
        const sh = $("#xs-sheet").value;
        const rows = XLSX.utils.sheet_to_json(state.xlsSplitWb.Sheets[sh], { defval: "" });
        if (!rows.length) return toast("工作表为空");

        if (mode === "by_rows") {
          const chunk = Math.max(1, parseInt($("#xs-rows").value, 10) || 500);
          for (let i = 0; i < rows.length; i += chunk) {
            count++;
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.slice(i, i + chunk)), "数据");
            zip.file(`${base}_part${String(count).padStart(2, "0")}.xlsx`, XLSX.write(wb, { bookType: "xlsx", type: "array" }));
          }
        } else {
          const col = $("#xs-col").value;
          const groups = new Map();
          for (const r of rows) {
            const k = String(r[col] ?? "").trim() || "空值";
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(r);
          }
          for (const [k, list] of groups.entries()) {
            count++;
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list), safeName(k).slice(0, 31));
            zip.file(`${base}_${safeName(k).slice(0, 36)}.xlsx`, XLSX.write(wb, { bookType: "xlsx", type: "array" }));
          }
        }
      }
      const zblob = await zip.generateAsync({ type: "blob" });
      showResult("xs-result", `已拆分为 ${count} 个 Excel 文件`, zblob, `${base}_拆分结果.zip`);
    });
  }

  // ---------------- 4. FILE DEDUP & RENAME ----------------

  async function sha256File(file) {
    const buf = await file.arrayBuffer();
    if (crypto.subtle) {
      const hashBuf = await crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Fallback fast FNV-1a + length for non-HTTPS LAN HTTP context where crypto.subtle may be unavailable
    const bytes = new Uint8Array(buf);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < bytes.length; i++) {
      h1 ^= bytes[i];
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= bytes[bytes.length - 1 - i];
      h2 = Math.imul(h2, 0x811c9dc5);
    }
    return `${bytes.length}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
  }

  function computeRenamePlan() {
    const find = $("#rn-find").value;
    const rep = $("#rn-rep").value;
    const useRegex = $("#rn-regex").checked;
    const pre = $("#rn-pre").value;
    const suf = $("#rn-suf").value;
    const numMode = $("#rn-num").value;
    const base = $("#rn-base").value.trim() || "文件";
    const start = parseInt($("#rn-start").value, 10) || 1;
    let rx = null;
    if (find && useRegex) rx = new RegExp(find, "gi");

    return state.renameFiles.map((f, idx) => {
      let s = stemOf(f.name);
      const ext = extOf(f.name);
      if (find) {
        s = rx ? s.replace(rx, rep) : s.split(find).join(rep);
      }
      const num = String(start + idx).padStart(3, "0");
      if (numMode === "suffix") s = `${s}_${num}`;
      else if (numMode === "prefix") s = `${num}_${s}`;
      else if (numMode === "replace") s = `${base}_${num}`;
      s = safeName(`${pre}${s}${suf}`);
      return { file: f, oldName: f.name, newName: `${s}${ext}` };
    });
  }

  function initFileModule() {
    // Dedup
    $("#dd-input").addEventListener("change", (e) => {
      state.dedupFiles.push(...Array.from(e.target.files || []));
      e.target.value = "";
      $("#dd-count").textContent = String(state.dedupFiles.length);
    });
    $("#dd-clear").addEventListener("click", () => {
      state.dedupFiles = [];
      $("#dd-count").textContent = "0";
      $("#dd-groups").innerHTML = "";
      $("#dd-result").classList.remove("show");
    });
    $("#dd-scan").addEventListener("click", async () => {
      if (state.dedupFiles.length < 2) return toast("请至少选择 2 个文件进行查重");
      const map = new Map();
      for (const f of state.dedupFiles) {
        const h = await sha256File(f);
        if (!map.has(h)) map.set(h, []);
        map.get(h).push(f);
      }
      const dupGroups = [];
      const uniqueList = [];
      let dupCount = 0;
      let wasted = 0;

      for (const list of map.values()) {
        uniqueList.push(list[0]);
        if (list.length > 1) {
          dupGroups.push(list);
          dupCount += list.length - 1;
          wasted += list[0].size * (list.length - 1);
        }
      }
      state.dedupUnique = uniqueList;

      const wrap = $("#dd-groups");
      if (!dupGroups.length) {
        wrap.innerHTML = `<div class="hint-note" style="color:var(--success);font-weight:700;">🎉 非常干净！选中的 ${state.dedupFiles.length} 个文件没有重复。</div>`;
        $("#dd-result").classList.remove("show");
        return;
      }

      wrap.innerHTML = dupGroups
        .map(
          (g, idx) => `
        <div class="dup-card">
          <div class="dup-head"><strong>重复组 #${idx + 1} (${g.length} 份)</strong><span>${fmtBytes(g[0].size)}</span></div>
          ${g.map((f, i) => `<div class="file-row"><div class="file-name">${esc(f.name)}</div><span class="badge ${i === 0 ? "ok" : "err"}">${i === 0 ? "保留" : "重复"}</span></div>`).join("")}
        </div>`
        )
        .join("");

      const resEl = $("#dd-result");
      resEl.classList.add("show");
      resEl.innerHTML = `<div><strong>发现 ${dupCount} 个重复副本（可省 ${fmtBytes(wasted)}）</strong></div>`;
      const btn = document.createElement("button");
      btn.className = "btn btn-success btn-sm";
      btn.textContent = `📦 打包下载去重后的 ${uniqueList.length} 个唯一文件 (ZIP)`;
      btn.addEventListener("click", async () => {
        const zip = new JSZip();
        uniqueList.forEach((f, i) => zip.file(`${i + 1}_${f.name}`, f));
        triggerDownload(await zip.generateAsync({ type: "blob" }), "去重后文件.zip");
      });
      resEl.appendChild(btn);
    });

    // Rename
    const refreshRename = () => {
      $("#rn-count").textContent = String(state.renameFiles.length);
      const body = $("#rn-preview");
      if (!state.renameFiles.length) {
        body.innerHTML = `<tr><td colspan="2" style="text-align:center;color:var(--text-muted);padding:16px;">请先选择文件</td></tr>`;
        return;
      }
      try {
        const plan = computeRenamePlan();
        body.innerHTML = plan
          .map((it) => `<tr><td>${esc(it.oldName)}</td><td style="color:var(--accent);font-weight:600;">${esc(it.newName)}</td></tr>`)
          .join("");
      } catch (err) {
        body.innerHTML = `<tr><td colspan="2" style="color:var(--danger);">规则错误：${esc(err.message)}</td></tr>`;
      }
    };

    $("#rn-input").addEventListener("change", (e) => {
      state.renameFiles.push(...Array.from(e.target.files || []));
      e.target.value = "";
      refreshRename();
    });
    $("#rn-clear").addEventListener("click", () => {
      state.renameFiles = [];
      refreshRename();
    });
    $$(".rn-rule").forEach((el) => {
      el.addEventListener("input", refreshRename);
      el.addEventListener("change", refreshRename);
    });
    $("#rn-run").addEventListener("click", async () => {
      if (!state.renameFiles.length) return toast("请先选择要改名的文件");
      const plan = computeRenamePlan();
      const zip = new JSZip();
      const used = new Set();
      for (const it of plan) {
        let name = it.newName;
        let k = 1;
        while (used.has(name.toLowerCase())) {
          name = `${stemOf(it.newName)}_${k++}${extOf(it.newName)}`;
        }
        used.add(name.toLowerCase());
        zip.file(name, it.file);
      }
      const blob = await zip.generateAsync({ type: "blob" });
      triggerDownload(blob, "批量改名结果.zip");
      toast(`已打包 ${plan.length} 个改名后的文件`);
    });
  }

  // ---------------- 5. OCR & SUBTITLE MODULE ----------------

  function parseSubTime(t) {
    const m = t.trim().replace(",", ".").match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/);
    if (!m) return 0;
    return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
  }

  function fmtSubTime(sec, vtt = false) {
    const msTotal = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(msTotal / 3600000);
    const m = Math.floor((msTotal % 3600000) / 60000);
    const s = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    const sep = vtt ? "." : ",";
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sep}${String(ms).padStart(3, "0")}`;
  }

  function parseSubtitleCues(raw, filename) {
    const cues = [];
    const text = raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
    if (filename.toLowerCase().endsWith(".ass") || text.includes("[Events]")) {
      for (const line of text.split("\n")) {
        if (!line.startsWith("Dialogue:")) continue;
        const parts = line.slice(9).split(",");
        if (parts.length < 10) continue;
        const start = parseSubTime(parts[1]);
        const end = parseSubTime(parts[2]);
        const body = parts.slice(9).join(",").replace(/\{[^}]*\}/g, "").replace(/\\N/g, "\n").trim();
        if (body) cues.push({ start, end, text: body });
      }
      return cues;
    }

    const blocks = text.split(/\n{2,}/);
    for (const blk of blocks) {
      const lines = blk.split("\n").map((l) => l.trim()).filter(Boolean);
      const timeIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeIdx === -1) continue;
      const [a, b] = lines[timeIdx].split("-->");
      const body = lines.slice(timeIdx + 1).join("\n").replace(/<[^>]+>/g, "").trim();
      if (body) cues.push({ start: parseSubTime(a), end: parseSubTime(b.split(/\s+/)[0]), text: body });
    }
    return cues;
  }

  function initOcrModule() {
    $("#ocr-input").addEventListener("change", (e) => {
      state.ocrFiles = Array.from(e.target.files || []);
      $("#ocr-file-label").textContent = state.ocrFiles.length ? `已选 ${state.ocrFiles.length} 张图片` : "选择图片（支持拍照或相册多选）";
    });

    $("#ocr-run").addEventListener("click", async () => {
      if (!state.ocrFiles.length) return toast("请先选择图片");
      if (location.protocol === "file:") {
        toast("提示：直接双击 file:// 打开时浏览器会限制 OCR Worker，请用局域网脚本或静态网页访问");
      }
      const lang = $("#ocr-lang").value;
      const vendorBase = new URL("./vendor/", window.location.href).href;
      setProgress("ocr", true, 5, "正在初始化本地离线 OCR 引擎...");
      $("#ocr-run").disabled = true;

      let worker = null;
      try {
        worker = await Tesseract.createWorker(lang, 1, {
          workerPath: vendorBase + "worker.min.js",
          corePath: vendorBase,
          langPath: vendorBase + "tessdata",
          workerBlobURL: false,
          logger: (m) => {
            if (m.status === "recognizing text" && typeof m.progress === "number") {
              setProgress("ocr", true, Math.round(m.progress * 100), "正在本地离线识别文字...");
            }
          },
        });

        const sections = [];
        for (let i = 0; i < state.ocrFiles.length; i++) {
          const f = state.ocrFiles[i];
          setProgress("ocr", true, (i / state.ocrFiles.length) * 100, `识别 (${i + 1}/${state.ocrFiles.length})：${f.name}`);
          const { data } = await worker.recognize(f);
          const clean = (data.text || "").trim();
          sections.push(state.ocrFiles.length > 1 ? `===== ${f.name} =====\n${clean}` : clean);
        }
        $("#ocr-out").value = sections.join("\n\n");
        setProgress("ocr", true, 100, "识别完成！");
        toast("离线 OCR 识别完成");
      } catch (err) {
        toast("OCR 失败：" + err.message);
      } finally {
        if (worker) await worker.terminate();
        $("#ocr-run").disabled = false;
      }
    });

    $("#ocr-copy").addEventListener("click", () => {
      const txt = $("#ocr-out").value;
      if (!txt) return toast("暂无可复制内容");
      navigator.clipboard?.writeText(txt).then(() => toast("已复制全文"));
    });
    $("#ocr-save").addEventListener("click", () => {
      const txt = $("#ocr-out").value;
      if (!txt) return toast("暂无内容");
      triggerDownload(new Blob([txt], { type: "text/plain;charset=utf-8" }), "OCR识别结果.txt");
    });

    // Subtitles
    $("#sub-input").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.subFile = f;
      $("#sub-file-label").textContent = f.name;
      state.subRaw = await f.text();
    });
    $("#sub-run").addEventListener("click", () => {
      if (!state.subFile) return toast("请先选择字幕文件");
      const cues = parseSubtitleCues(state.subRaw, state.subFile.name);
      if (!cues.length) return toast("未能解析出有效字幕条目");
      const shift = parseFloat($("#sub-shift").value) || 0;
      const fmt = $("#sub-fmt").value;
      let output = "";
      if (fmt === "txt") {
        output = cues.map((c) => c.text).join("\n");
      } else if (fmt === "vtt") {
        output = "WEBVTT\n\n" + cues.map((c) => `${fmtSubTime(c.start + shift, true)} --> ${fmtSubTime(c.end + shift, true)}\n${c.text}\n`).join("\n");
      } else {
        output = cues.map((c, i) => `${i + 1}\n${fmtSubTime(c.start + shift, false)} --> ${fmtSubTime(c.end + shift, false)}\n${c.text}\n`).join("\n");
      }
      $("#sub-out").value = output;
      triggerDownload(new Blob([output], { type: "text/plain;charset=utf-8" }), `${safeName(stemOf(state.subFile.name))}.${fmt}`);
      toast(`已导出 ${cues.length} 条字幕`);
    });
    $("#sub-copy").addEventListener("click", () => {
      const txt = $("#sub-out").value;
      if (!txt) return toast("暂无内容");
      navigator.clipboard?.writeText(txt).then(() => toast("已复制字幕"));
    });
  }

  // ---------------- 6. VIDEO COMPRESS & FRAME EXTRACT ----------------

  function loadVideoMeta(file) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      const url = URL.createObjectURL(file);
      v.onloadedmetadata = () => resolve({ video: v, url });
      v.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("浏览器无法解码该视频格式"));
      };
      v.src = url;
    });
  }

  function initVideoModule() {
    $("#vc-input").addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.vcFile = f;
      $("#vc-file-label").textContent = f.name;
      $("#vc-file-meta").textContent = `原始大小：${fmtBytes(f.size)}`;
    });

    $("#vc-run").addEventListener("click", async () => {
      if (!state.vcFile) return toast("请先选择视频");
      if (typeof MediaRecorder === "undefined") return toast("当前浏览器不支持 MediaRecorder 压缩");

      $("#vc-run").disabled = true;
      setProgress("vc", true, 3, "准备解码并压缩视频...");
      let url = "";
      try {
        const loaded = await loadVideoMeta(state.vcFile);
        const video = loaded.video;
        url = loaded.url;

        const maxH = Number($("#vc-res").value) || 480;
        const bitrate = Number($("#vc-bitrate").value) || 1000000;
        let w = video.videoWidth || 640;
        let h = video.videoHeight || 360;
        if (h > maxH) {
          w = Math.round((w * maxH) / h);
          h = maxH;
        }
        w = w - (w % 2);
        h = h - (h % 2);

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");

        const mimeCandidates = ["video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
        const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
        const ext = mimeType.includes("mp4") ? ".mp4" : ".webm";

        const stream = canvas.captureStream(24);
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate });
        const chunks = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const donePromise = new Promise((res) => (recorder.onstop = res));
        recorder.start(250);
        video.playbackRate = 1.0;
        await video.play();

        const dur = Math.max(0.1, video.duration || 1);
        const drawLoop = () => {
          if (video.paused || video.ended) return;
          ctx.drawImage(video, 0, 0, w, h);
          setProgress("vc", true, (video.currentTime / dur) * 98, `压缩中 ${Math.round(video.currentTime)}s / ${Math.round(dur)}s`);
          requestAnimationFrame(drawLoop);
        };
        drawLoop();

        await new Promise((res) => (video.onended = res));
        recorder.stop();
        await donePromise;

        const outBlob = new Blob(chunks, { type: mimeType || "video/webm" });
        const saved = ((1 - outBlob.size / state.vcFile.size) * 100).toFixed(1);
        setProgress("vc", true, 100, "压缩完成！");
        showResult(
          "vc-result",
          `${w}×${h} 压缩完成：${fmtBytes(state.vcFile.size)} → ${fmtBytes(outBlob.size)}（节省 ${saved}%）`,
          outBlob,
          `${safeName(stemOf(state.vcFile.name))}_compressed${ext}`
        );
      } catch (err) {
        toast("视频压缩失败：" + err.message);
      } finally {
        if (url) URL.revokeObjectURL(url);
        $("#vc-run").disabled = false;
      }
    });

    // Video Frame Extractor
    $("#vf-input").addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.vfFile = f;
      $("#vf-file-label").textContent = `${f.name} (${fmtBytes(f.size)})`;
    });

    $("#vf-run").addEventListener("click", async () => {
      if (!state.vfFile) return toast("请先选择视频");
      $("#vf-run").disabled = true;
      setProgress("vf", true, 5, "正在加载视频...");
      let url = "";
      try {
        const loaded = await loadVideoMeta(state.vfFile);
        const video = loaded.video;
        url = loaded.url;

        const interval = Math.max(0.5, parseFloat($("#vf-interval").value) || 2);
        const maxCount = Math.max(1, Math.min(120, parseInt($("#vf-max").value, 10) || 30));
        const dur = video.duration || 0;
        const times = [];
        for (let t = 0; t < dur && times.length < maxCount; t += interval) times.push(t);
        if (!times.length) times.push(0);

        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 360;
        const ctx = canvas.getContext("2d");
        const zip = new JSZip();

        for (let i = 0; i < times.length; i++) {
          await new Promise((res) => {
            video.onseeked = res;
            video.currentTime = Math.min(dur - 0.05, times[i]);
          });
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.9));
          zip.file(`frame_${String(i + 1).padStart(3, "0")}_${times[i].toFixed(1)}s.jpg`, blob);
          setProgress("vf", true, ((i + 1) / times.length) * 95, `已截取 ${i + 1}/${times.length} 帧`);
        }

        const zblob = await zip.generateAsync({ type: "blob" });
        setProgress("vf", true, 100, "抽帧完成！");
        showResult("vf-result", `共截取 ${times.length} 张高清视频画面`, zblob, `${safeName(stemOf(state.vfFile.name))}_截图.zip`);
      } catch (err) {
        toast("抽帧失败：" + err.message);
      } finally {
        if (url) URL.revokeObjectURL(url);
        $("#vf-run").disabled = false;
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    initShell();
    initImageModule();
    initPdfModule();
    initExcelModule();
    initFileModule();
    initOcrModule();
    initVideoModule();
  });
})();
