const uploadInput = document.getElementById("uploadInput");
const generateBtn = document.getElementById("generateBtn");
const downloadBtn = document.getElementById("downloadBtn");
const statusText = document.getElementById("statusText");
const sourceCanvas = document.getElementById("sourceCanvas");
const resultCanvas = document.getElementById("resultCanvas");
const sourcePlaceholder = document.getElementById("sourcePlaceholder");
const resultPlaceholder = document.getElementById("resultPlaceholder");

const sourceCtx = sourceCanvas.getContext("2d");
const resultCtx = resultCanvas.getContext("2d");

let loadedImage = null;
let finalExportDataUrl = "";

const OUTPUT_SIZE = 4096;
const PREVIEW_SIZE = 800;

const processingConfig = {
  gammaLift: 1.03,
  brightnessBoost: 7,
  contrast: 1.08,
  saturation: 1.05,
  whitePull: 0.88,
  subjectHeightRatio: 0.84,
  footRoomRatio: 0.08,
  maskSoftness: 10
};

uploadInput.addEventListener("change", handleUpload);
generateBtn.addEventListener("click", generateProductImage);
downloadBtn.addEventListener("click", downloadResult);

setCanvasPlaceholder(sourceCtx, "尚未上传图片");
setCanvasPlaceholder(resultCtx, "点击“生成产品图”后显示结果");

function setStatus(message, isError = false) {
  statusText.textContent = message;
  statusText.style.color = isError ? "#b91c1c" : "#6b7280";
}

function handleUpload(event) {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  if (!file.type.startsWith("image/")) {
    setStatus("请选择图片文件（jpg、png、webp 等）。", true);
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      loadedImage = img;
      drawContain(sourceCtx, loadedImage, sourceCanvas.width, sourceCanvas.height, "#ffffff");
      sourcePlaceholder.style.display = "none";
      resultPlaceholder.style.display = "";
      clearCanvas(resultCtx, "#fafafa");
      setStatus("图片已上传，点击“生成产品图”。");
      downloadBtn.disabled = true;
      finalExportDataUrl = "";
    };
    img.onerror = () => {
      setStatus("图片读取失败，请换一张图片试试。", true);
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(file);
}

async function generateProductImage() {
  if (!loadedImage) {
    setStatus("请先上传图片。", true);
    return;
  }

  setStatus("正在生成产品图，请稍候...");
  generateBtn.disabled = true;
  downloadBtn.disabled = true;
  resultPlaceholder.style.display = "none";

  await nextFrame();

  try {
    const workingCanvas = document.createElement("canvas");
    const maxSide = 2048;
    const scale = Math.min(maxSide / loadedImage.width, maxSide / loadedImage.height, 1);
    workingCanvas.width = Math.max(1, Math.round(loadedImage.width * scale));
    workingCanvas.height = Math.max(1, Math.round(loadedImage.height * scale));
    const workingCtx = workingCanvas.getContext("2d", { willReadFrequently: true });
    workingCtx.drawImage(loadedImage, 0, 0, workingCanvas.width, workingCanvas.height);

    let imageData = workingCtx.getImageData(0, 0, workingCanvas.width, workingCanvas.height);
    imageData = tuneBaseColor(imageData, processingConfig);
    imageData = unsharpMask(imageData, workingCanvas.width, workingCanvas.height, 1, 0.8);
    workingCtx.putImageData(imageData, 0, 0);

    const matte = buildForegroundMatte(imageData, workingCanvas.width, workingCanvas.height);
    const bbox = detectSubjectBoundingBox(matte, workingCanvas.width, workingCanvas.height);

    if (!bbox) {
      throw new Error("无法识别主体，请使用背景更干净的实拍图。");
    }

    const subjectCanvas = document.createElement("canvas");
    subjectCanvas.width = workingCanvas.width;
    subjectCanvas.height = workingCanvas.height;
    const subjectCtx = subjectCanvas.getContext("2d");
    const cutoutData = applyAlphaMask(imageData, matte, workingCanvas.width, workingCanvas.height);
    subjectCtx.putImageData(cutoutData, 0, 0);

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = OUTPUT_SIZE;
    outputCanvas.height = OUTPUT_SIZE;
    const outputCtx = outputCanvas.getContext("2d");

    renderStudioStyle(outputCtx, subjectCanvas, bbox);

    resultCtx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    resultCtx.drawImage(outputCanvas, 0, 0, PREVIEW_SIZE, PREVIEW_SIZE);

    finalExportDataUrl = outputCanvas.toDataURL("image/png");
    downloadBtn.disabled = false;
    setStatus("产品图生成完成，可以下载高清图。");
  } catch (error) {
    setStatus(error.message || "生成失败，请换图后重试。", true);
    resultPlaceholder.style.display = "";
  } finally {
    generateBtn.disabled = false;
  }
}

function renderStudioStyle(ctx, subjectCanvas, bbox) {
  const size = OUTPUT_SIZE;
  ctx.clearRect(0, 0, size, size);

  const bgGradient = ctx.createLinearGradient(0, 0, 0, size);
  bgGradient.addColorStop(0, "#ffffff");
  bgGradient.addColorStop(1, "#fdfdfd");
  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, size, size);

  const subjectW = bbox.width;
  const subjectH = bbox.height;
  const targetH = size * processingConfig.subjectHeightRatio;
  const subjectScale = targetH / subjectH;
  const drawW = subjectW * subjectScale;
  const drawH = subjectH * subjectScale;
  const drawX = (size - drawW) / 2;
  const drawBottom = size - size * processingConfig.footRoomRatio;
  const drawY = drawBottom - drawH;

  const shadowCenterX = size / 2;
  const shadowCenterY = drawBottom + size * 0.015;
  const shadowRadiusX = Math.max(drawW * 0.28, size * 0.15);
  const shadowRadiusY = Math.max(drawH * 0.04, size * 0.03);
  drawSoftShadow(ctx, shadowCenterX, shadowCenterY, shadowRadiusX, shadowRadiusY);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    subjectCanvas,
    bbox.x,
    bbox.y,
    bbox.width,
    bbox.height,
    drawX,
    drawY,
    drawW,
    drawH
  );

  // Mild global white pull to keep clean e-commerce look.
  const finalData = ctx.getImageData(0, 0, size, size);
  whiteBackgroundRefine(finalData);
  ctx.putImageData(finalData, 0, 0);
}

function drawSoftShadow(ctx, cx, cy, rx, ry) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grd = ctx.createRadialGradient(0, 0, 0.2, 0, 0, 1.6);
  grd.addColorStop(0, "rgba(0,0,0,0.20)");
  grd.addColorStop(0.55, "rgba(0,0,0,0.10)");
  grd.addColorStop(1, "rgba(0,0,0,0.00)");
  ctx.fillStyle = grd;
  ctx.beginPath();
  ctx.arc(0, 0, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function tuneBaseColor(imageData, config) {
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    r = 255 * Math.pow(r / 255, 1 / config.gammaLift);
    g = 255 * Math.pow(g / 255, 1 / config.gammaLift);
    b = 255 * Math.pow(b / 255, 1 / config.gammaLift);

    r = (r - 128) * config.contrast + 128 + config.brightnessBoost;
    g = (g - 128) * config.contrast + 128 + config.brightnessBoost;
    b = (b - 128) * config.contrast + 128 + config.brightnessBoost;

    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = gray + (r - gray) * config.saturation;
    g = gray + (g - gray) * config.saturation;
    b = gray + (b - gray) * config.saturation;

    data[i] = clamp255(r);
    data[i + 1] = clamp255(g);
    data[i + 2] = clamp255(b);
  }
  return imageData;
}

function buildForegroundMatte(imageData, width, height) {
  const data = imageData.data;
  const bgColor = estimateBackgroundColor(data, width, height);
  const matte = new Float32Array(width * height);
  const borderDistanceMap = buildBorderDistanceMap(width, height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const i = idx * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

      const dr = r - bgColor.r;
      const dg = g - bgColor.g;
      const db = b - bgColor.b;
      const colorDistance = Math.sqrt(dr * dr + dg * dg + db * db) / 441.6729559;

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;

      const nearBorder = borderDistanceMap[idx] < 0.16 ? 1 : 0;
      const bgLike = (1 - colorDistance) * 0.58 + luma * 0.24 + (1 - sat) * 0.18;
      const bgPenalty = nearBorder ? 0.08 : 0;
      const fgScore = colorDistance * 0.68 + sat * 0.2 + (1 - luma) * 0.12;

      let alpha = fgScore - (bgLike - bgPenalty) * 0.55;
      alpha = smoothstep(0.06, 0.32, alpha);
      matte[idx] = alpha;
    }
  }

  return blurFloatMask(matte, width, height, processingConfig.maskSoftness);
}

function estimateBackgroundColor(data, width, height) {
  const samples = [];
  const edge = Math.max(3, Math.round(Math.min(width, height) * 0.08));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const onEdge = x < edge || y < edge || x >= width - edge || y >= height - edge;
      if (!onEdge) continue;
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      samples.push({ r, g, b, luma });
    }
  }

  samples.sort((a, b) => b.luma - a.luma);
  const top = samples.slice(0, Math.max(100, Math.floor(samples.length * 0.35)));
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (const p of top) {
    sr += p.r;
    sg += p.g;
    sb += p.b;
  }
  const n = Math.max(1, top.length);
  return { r: sr / n, g: sg / n, b: sb / n };
}

function buildBorderDistanceMap(width, height) {
  const out = new Float32Array(width * height);
  const maxDist = Math.min(width, height) / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.min(x, y, width - 1 - x, height - 1 - y);
      out[y * width + x] = d / maxDist;
    }
  }
  return out;
}

function blurFloatMask(mask, width, height, radius) {
  if (radius <= 0) return mask;
  const tmp = new Float32Array(mask.length);
  const out = new Float32Array(mask.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k;
        if (xx < 0 || xx >= width) continue;
        sum += mask[y * width + xx];
        count++;
      }
      tmp[y * width + x] = sum / count;
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k;
        if (yy < 0 || yy >= height) continue;
        sum += tmp[yy * width + x];
        count++;
      }
      out[y * width + x] = sum / count;
    }
  }
  return out;
}

function detectSubjectBoundingBox(mask, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const threshold = 0.11;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = mask[y * width + x];
      if (a < threshold) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0 || maxY < 0) return null;

  const padX = Math.round((maxX - minX + 1) * 0.03);
  const padY = Math.round((maxY - minY + 1) * 0.03);
  return {
    x: Math.max(0, minX - padX),
    y: Math.max(0, minY - padY),
    width: Math.min(width, maxX + padX) - Math.max(0, minX - padX),
    height: Math.min(height, maxY + padY) - Math.max(0, minY - padY)
  };
}

function applyAlphaMask(imageData, mask, width, height) {
  const out = new ImageData(width, height);
  const src = imageData.data;
  const dst = out.data;

  for (let i = 0; i < mask.length; i++) {
    const s = i * 4;
    const alpha = Math.round(clamp01(mask[i]) * 255);
    dst[s] = src[s];
    dst[s + 1] = src[s + 1];
    dst[s + 2] = src[s + 2];
    dst[s + 3] = alpha;
  }
  return out;
}

function whiteBackgroundRefine(imageData) {
  const data = imageData.data;
  const whitePull = processingConfig.whitePull;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a > 0.97) continue;

    const bgFactor = 1 - a;
    data[i] = clamp255(data[i] * (1 - bgFactor) + 255 * bgFactor * whitePull);
    data[i + 1] = clamp255(data[i + 1] * (1 - bgFactor) + 255 * bgFactor * whitePull);
    data[i + 2] = clamp255(data[i + 2] * (1 - bgFactor) + 255 * bgFactor * whitePull);
    data[i + 3] = 255;
  }
}

function unsharpMask(imageData, width, height, radius = 1, amount = 0.7) {
  const src = imageData.data;
  const blur = new Uint8ClampedArray(src.length);

  const kernel = buildGaussianKernel(radius);
  const tmp = new Float32Array(src.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const xx = clampInt(x + k, 0, width - 1);
          const idx = (y * width + xx) * 4 + c;
          sum += src[idx] * kernel[k + radius];
        }
        tmp[(y * width + x) * 4 + c] = sum;
      }
      tmp[(y * width + x) * 4 + 3] = src[(y * width + x) * 4 + 3];
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const yy = clampInt(y + k, 0, height - 1);
          const idx = (yy * width + x) * 4 + c;
          sum += tmp[idx] * kernel[k + radius];
        }
        blur[(y * width + x) * 4 + c] = clamp255(sum);
      }
      blur[(y * width + x) * 4 + 3] = src[(y * width + x) * 4 + 3];
    }
  }

  const out = new ImageData(width, height);
  const dst = out.data;
  for (let i = 0; i < src.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const detail = src[i + c] - blur[i + c];
      dst[i + c] = clamp255(src[i + c] + detail * amount);
    }
    dst[i + 3] = src[i + 3];
  }
  return out;
}

function buildGaussianKernel(radius) {
  const sigma = Math.max(0.5, radius * 0.8);
  const kernel = [];
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const value = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel.push(value);
    sum += value;
  }
  return kernel.map((v) => v / sum);
}

function drawContain(ctx, image, width, height, fill = "#fff") {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);

  const scale = Math.min(width / image.width, height / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  const x = (width - w) / 2;
  const y = (height - h) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, x, y, w, h);
}

function clearCanvas(ctx, color = "#ffffff") {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

function downloadResult() {
  if (!finalExportDataUrl) {
    setStatus("请先生成产品图。", true);
    return;
  }
  const a = document.createElement("a");
  a.href = finalExportDataUrl;
  a.download = `five-toe-socks-product-${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function setCanvasPlaceholder(ctx, text) {
  clearCanvas(ctx, "#fafafa");
  ctx.fillStyle = "#9ca3af";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "15px sans-serif";
  ctx.fillText(text, ctx.canvas.width / 2, ctx.canvas.height / 2);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function clamp255(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function clampInt(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
