/**
 * Canvas renderer for a pairing QR code.
 *
 * The pure encoder returns a QR Code Model 2 matrix; this module only paints it. The canvas
 * carries its own white quiet zone and black modules so it stays scannable in either theme, and
 * never uses a remote image or markup sink.
 */
import { encodeQrMatrix } from "../../domain/qrCode.js";

const QUIET_ZONE_MODULES = 4;
const MODULE_PX = 8;

export function createQrCanvas(text, label = "Pairing QR code") {
  const matrix = encodeQrMatrix(text);
  const sideModules = matrix.length + QUIET_ZONE_MODULES * 2;

  const canvas = document.createElement("canvas");
  canvas.className = "pair-qr";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", label);
  canvas.textContent = label;
  canvas.width = sideModules * MODULE_PX;
  canvas.height = sideModules * MODULE_PX;

  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000000";
  for (let row = 0; row < matrix.length; row += 1) {
    for (let col = 0; col < matrix[row].length; col += 1) {
      if (!matrix[row][col]) continue;
      context.fillRect(
        (QUIET_ZONE_MODULES + col) * MODULE_PX,
        (QUIET_ZONE_MODULES + row) * MODULE_PX,
        MODULE_PX,
        MODULE_PX,
      );
    }
  }

  return canvas;
}
