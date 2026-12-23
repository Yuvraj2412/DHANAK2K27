'use client';

/**
 * Custom-template Web Certificate rendering & export utilities.
 * Draws participant details directly onto an admin-uploaded PNG/JPG certificate
 * template at its native high resolution for crisp downloads and printing.
 */

export const CERT_WIDTH = 2000;
export const CERT_HEIGHT = 1414;

export const DEFAULT_TEMPLATE_LAYOUT = {
  nameX: 50,
  nameY: 50,
  fontSize: 64,
  fontColor: '#1A140E',
  fontFamily: 'Cinzel',
  fontWeight: '700',
  textTransform: 'none',
  showCollege: false,
  collegeX: 50,
  collegeY: 58,
  collegeFontSize: 28,
  collegeColor: '#4A4640',
  showCertId: false,
  certIdX: 50,
  certIdY: 92,
  certIdFontSize: 18,
  certIdColor: '#4A4640',
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) return reject(new Error('Missing certificate template URL.'));
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load certificate template image.'));
    img.src = src;
  });
}

function resolveTemplateSrc(templatePath, templateUrl) {
  if (templatePath) {
    return `/api/certificates/template?path=${encodeURIComponent(templatePath)}`;
  }
  return templateUrl || '';
}

function formatTextTransform(text, transform) {
  const str = String(text || '').trim();
  if (transform === 'uppercase') return str.toUpperCase();
  if (transform === 'capitalize') {
    return str.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return str;
}

function buildFontCss(weight, sizePx, family) {
  const stackMap = {
    Cinzel: '"Cinzel", "Georgia", "Times New Roman", serif',
    'Space Grotesk': '"Space Grotesk", system-ui, -apple-system, sans-serif',
    Georgia: 'Georgia, "Times New Roman", serif',
    'Times New Roman': '"Times New Roman", Georgia, serif',
    'sans-serif': 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
  };
  const stack = stackMap[family] || stackMap.Cinzel;
  return `${weight || '700'} ${Math.round(sizePx)}px ${stack}`;
}

/**
 * Renders a participant's certificate onto `canvas` using the uploaded custom
 * PNG/JPG template image and saved coordinates/styling.
 */
export async function renderCustomTemplateCertificate(canvas, options = {}) {
  if (!canvas) return false;

  const {
    templatePath = '',
    templateUrl = '',
    participantName = '',
    college = '',
    certificateId = '',
    layout: rawLayout = {},
    showGuide = false,
  } = options;

  const layout = { ...DEFAULT_TEMPLATE_LAYOUT, ...(rawLayout || {}) };
  const primarySrc = resolveTemplateSrc(templatePath, templateUrl);
  if (!primarySrc) return false;

  let img = null;
  try {
    img = await loadImage(primarySrc);
  } catch {
    if (templateUrl && primarySrc !== templateUrl) {
      img = await loadImage(templateUrl);
    } else {
      throw new Error('Failed to load certificate template image.');
    }
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font loading timeout
    }
  }

  const width = img.naturalWidth || CERT_WIDTH;
  const height = img.naturalHeight || CERT_HEIGHT;
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // 1. Draw the uploaded custom template image full-bleed
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  // Scale font sizes relative to a 2000px-wide baseline so coordinates/sizes
  // stay proportional across 1200px, 2000px, or 3500px templates.
  const scale = width / 2000;

  // 2. Participant Name (auto-shrinks smoothly if a very long name overflows 84% width)
  const displayName = formatTextTransform(participantName, layout.textTransform);
  const nameX = (layout.nameX / 100) * width;
  const nameY = (layout.nameY / 100) * height;

  if (displayName) {
    let fontSizePx = layout.fontSize * scale;
    const maxNameWidth = width * 0.84;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = layout.fontColor || '#1A140E';
    ctx.font = buildFontCss(layout.fontWeight, fontSizePx, layout.fontFamily);

    const measured = ctx.measureText(displayName).width;
    if (measured > maxNameWidth && measured > 0) {
      fontSizePx = Math.max(14 * scale, fontSizePx * (maxNameWidth / measured));
      ctx.font = buildFontCss(layout.fontWeight, fontSizePx, layout.fontFamily);
    }

    ctx.fillText(displayName, nameX, nameY);
  }

  // Optional alignment crosshair guide (admin calibration preview only)
  if (showGuide) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 107, 0, 0.55)';
    ctx.lineWidth = Math.max(1.5, 2 * scale);
    ctx.setLineDash([8 * scale, 6 * scale]);
    ctx.beginPath();
    ctx.moveTo(0, nameY);
    ctx.lineTo(width, nameY);
    ctx.moveTo(nameX, 0);
    ctx.lineTo(nameX, height);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Optional College / Institution line
  if (layout.showCollege && college && String(college).trim()) {
    const colX = (layout.collegeX / 100) * width;
    const colY = (layout.collegeY / 100) * height;
    const colSizePx = layout.collegeFontSize * scale;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = layout.collegeColor || '#4A4640';
    ctx.font = buildFontCss('500', colSizePx, layout.fontFamily);
    ctx.fillText(String(college).trim(), colX, colY);
  }

  // 4. Optional Certificate ID stamp
  if (layout.showCertId && certificateId && String(certificateId).trim()) {
    const idX = (layout.certIdX / 100) * width;
    const idY = (layout.certIdY / 100) * height;
    const idSizePx = layout.certIdFontSize * scale;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = layout.certIdColor || '#4A4640';
    ctx.font = `600 ${Math.round(idSizePx)}px monospace`;
    ctx.fillText(String(certificateId).trim(), idX, idY);
  }

  return true;
}

/**
 * Exports the rendered canvas as raw PNG binary bytes (`Uint8Array`) for ZIP archiving.
 */
export async function canvasToPngBytes(canvas) {
  if (!canvas) throw new Error('Missing canvas element.');
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode certificate PNG.'));
    }, 'image/png', 1.0);
  });
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Downloads the rendered canvas as a high-resolution PNG file.
 */
export function downloadCanvasAsPNG(canvas, filename = 'certificate.png') {
  if (!canvas) return;
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png', 1.0);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Opens a print-friendly window sized to the template orientation for Printing / Save as PDF.
 */
export function printCanvasCertificate(canvas, title = 'Certificate') {
  if (!canvas) return;
  const dataUrl = canvas.toDataURL('image/png', 1.0);
  const isPortrait = canvas.height > canvas.width;
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups in your browser to print or save as PDF.');
    return;
  }

  const safeTitle = String(title || 'Certificate').replace(/[<>&"]/g, '');
  printWindow.document.write(`<!DOCTYPE html>
<html>
  <head>
    <title>${safeTitle}</title>
    <style>
      @page {
        size: A4 ${isPortrait ? 'portrait' : 'landscape'};
        margin: 0;
      }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #fff;
      }
      img {
        max-width: 100vw;
        max-height: 100vh;
        width: auto;
        height: auto;
        object-fit: contain;
      }
    </style>
  </head>
  <body>
    <img src="${dataUrl}" onload="setTimeout(function(){ window.print(); }, 150);" />
  </body>
</html>`);
  printWindow.document.close();
}
