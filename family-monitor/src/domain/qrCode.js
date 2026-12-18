/**
 * Pure QR Code Model 2 encoder for the pairing code, matching what the Android parent app's
 * `ParentPairingScreen` encodes (the raw code string, no URL/label) and what the child scanner
 * decodes (`ChildPairingScreen.kt`).
 *
 * Fixed to version 2-M (25×25, byte mode): pairing codes are always 24 printable ASCII chars
 * (`generatePairingCode`), which fit the 26-byte version-2 M capacity in one Reed–Solomon block.
 * No dependency, DOM, network or storage: the test runner executes this module directly.
 */
export const QR_VERSION = 2;
export const QR_SIZE = 25;

const DATA_CODEWORDS = 28;
const ECC_CODEWORDS = 16;
const TOTAL_CODEWORDS = DATA_CODEWORDS + ECC_CODEWORDS;
const MAX_TEXT_LENGTH = DATA_CODEWORDS - 2; // mode + length header take 12 bits; 26 bytes fit v2-M
const GF_PRIMITIVE = 0x11d;
const FORMAT_GENERATOR = 0x537;
const FORMAT_MASK = 0x5412;
// Error correction level M has format indicator 00 (ISO/IEC 18004 table 12).
const ECC_LEVEL_FORMAT_BITS = 0b00;
const DATA_MODULE_COUNT = 359; // 44 codewords * 8 bits + 7 remainder bits (version 2)

export function encodeQrMatrix(text) {
  if (typeof text !== "string") throw new TypeError("QR text must be a string");
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) {
    throw new RangeError(`QR text must be 1..${MAX_TEXT_LENGTH} printable ASCII characters`);
  }
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) {
      throw new RangeError("QR text must contain printable ASCII characters only");
    }
  }

  const data = buildDataCodewords(text);
  const codewords = data.concat(reedSolomonRemainder(data, ECC_CODEWORDS));

  const { matrix, reserved, dataCoords } = buildBaseMatrix();
  const dataBits = [];
  for (const codeword of codewords) {
    for (let bit = 7; bit >= 0; bit -= 1) dataBits.push((codeword >>> bit) & 1);
  }
  while (dataBits.length < dataCoords.length) dataBits.push(0);
  if (dataCoords.length !== DATA_MODULE_COUNT) {
    throw new Error(`internal QR layout error: ${dataCoords.length} data modules`);
  }

  let best = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = matrix.map((row) => row.slice());
    for (let index = 0; index < dataCoords.length; index += 1) {
      const { row, col } = dataCoords[index];
      const masked = dataBits[index] === 1 !== maskApplies(mask, row, col);
      candidate[row][col] = masked;
    }
    placeFormatBits(candidate, mask);
    const penalty = penaltyScore(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      best = candidate;
    }
  }

  // Keep the reserved map used only while laying out modules; callers get the final booleans.
  void reserved;
  return best;
}

function buildDataCodewords(text) {
  const bits = [];
  const pushBits = (value, count) => {
    for (let shift = count - 1; shift >= 0; shift -= 1) bits.push((value >>> shift) & 1);
  };

  pushBits(0b0100, 4);
  pushBits(text.length, 8);
  for (let index = 0; index < text.length; index += 1) pushBits(text.charCodeAt(index), 8);

  const capacityBits = DATA_CODEWORDS * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let offset = 0; offset < bits.length; offset += 8) {
    let value = 0;
    for (let bit = 0; bit < 8; bit += 1) value = (value << 1) | bits[offset + bit];
    codewords.push(value);
  }
  let pad = true;
  while (codewords.length < DATA_CODEWORDS) {
    codewords.push(pad ? 0xec : 0x11);
    pad = !pad;
  }
  return codewords;
}

function reedSolomonRemainder(data, degree) {
  const generator = [1];
  for (let root = 0; root < degree; root += 1) {
    const factor = gfPow(2, root);
    const next = new Array(generator.length + 1).fill(0);
    for (let i = 0; i < generator.length; i += 1) {
      next[i] ^= generator[i];
      next[i + 1] ^= gfMul(generator[i], factor);
    }
    generator.length = 0;
    generator.push(...next);
  }

  const working = data.concat(new Array(degree).fill(0));
  for (let i = 0; i < data.length; i += 1) {
    const factor = working[i];
    if (factor === 0) continue;
    for (let j = 0; j < generator.length; j += 1) {
      working[i + j] ^= gfMul(generator[j], factor);
    }
  }
  return working.slice(data.length);
}

function gfMul(a, b) {
  let result = 0;
  let x = a;
  let y = b;
  for (let bit = 0; bit < 8; bit += 1) {
    if ((y & 1) !== 0) result ^= x;
    const high = (x & 0x80) !== 0;
    x = (x << 1) & 0xff;
    if (high) x ^= GF_PRIMITIVE & 0xff;
    y >>>= 1;
  }
  return result & 0xff;
}

function gfPow(base, exponent) {
  let result = 1;
  let value = base;
  let power = exponent;
  while (power > 0) {
    if ((power & 1) !== 0) result = gfMul(result, value);
    value = gfMul(value, value);
    power >>>= 1;
  }
  return result;
}

function buildBaseMatrix() {
  const matrix = Array.from({ length: QR_SIZE }, () => new Array(QR_SIZE).fill(false));
  const reserved = Array.from({ length: QR_SIZE }, () => new Array(QR_SIZE).fill(false));

  const setFunction = (row, col, dark) => {
    matrix[row][col] = dark;
    reserved[row][col] = true;
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const row = top + dr;
        const col = left + dc;
        if (row < 0 || row >= QR_SIZE || col < 0 || col >= QR_SIZE) continue;
        let dark = false;
        if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
          const distance = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          dark = distance !== 2;
        }
        setFunction(row, col, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, QR_SIZE - 7);
  drawFinder(QR_SIZE - 7, 0);

  for (let index = 0; index < QR_SIZE; index += 1) {
    if (!reserved[6][index]) setFunction(6, index, index % 2 === 0);
    if (!reserved[index][6]) setFunction(index, 6, index % 2 === 0);
  }

  const alignmentRow = QR_SIZE - 7;
  const alignmentCol = QR_SIZE - 7;
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const distance = Math.max(Math.abs(dr), Math.abs(dc));
      setFunction(alignmentRow + dr, alignmentCol + dc, distance !== 1);
    }
  }

  for (const [row, col] of formatCoordinates()) setFunction(row, col, false);
  setFunction(4 * QR_VERSION + 9, 8, true);

  const dataCoords = [];
  let upward = true;
  for (let right = QR_SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < QR_SIZE; step += 1) {
      const row = upward ? QR_SIZE - 1 - step : step;
      for (let offset = 0; offset < 2; offset += 1) {
        const col = right - offset;
        if (!reserved[row][col]) dataCoords.push({ row, col });
      }
    }
    upward = !upward;
  }

  return { matrix, reserved, dataCoords };
}

function formatCoordinates() {
  const coords = [];
  for (let i = 0; i <= 5; i += 1) coords.push([i, 8]);
  coords.push([7, 8], [8, 8], [8, 7]);
  for (let i = 9; i < 15; i += 1) coords.push([8, 14 - i]);
  for (let i = 0; i < 8; i += 1) coords.push([8, QR_SIZE - 1 - i]);
  for (let i = 8; i < 15; i += 1) coords.push([QR_SIZE - 15 + i, 8]);
  return coords;
}

function placeFormatBits(matrix, mask) {
  const data = (ECC_LEVEL_FORMAT_BITS << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * FORMAT_GENERATOR);
  }
  const bits = ((data << 10) | remainder) ^ FORMAT_MASK;
  const bit = (index) => ((bits >>> index) & 1) !== 0;

  for (let i = 0; i <= 5; i += 1) matrix[i][8] = bit(i);
  matrix[7][8] = bit(6);
  matrix[8][8] = bit(7);
  matrix[8][7] = bit(8);
  for (let i = 9; i < 15; i += 1) matrix[8][14 - i] = bit(i);
  for (let i = 0; i < 8; i += 1) matrix[8][QR_SIZE - 1 - i] = bit(i);
  for (let i = 8; i < 15; i += 1) matrix[QR_SIZE - 15 + i][8] = bit(i);
}

function maskApplies(mask, row, col) {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function penaltyScore(matrix) {
  const size = matrix.length;
  let penalty = 0;

  for (let row = 0; row < size; row += 1) {
    let runColor = matrix[row][0];
    let runLength = 1;
    for (let col = 1; col < size; col += 1) {
      if (matrix[row][col] === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) penalty += runLength - 2;
        runColor = matrix[row][col];
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += runLength - 2;
  }

  for (let col = 0; col < size; col += 1) {
    let runColor = matrix[0][col];
    let runLength = 1;
    for (let row = 1; row < size; row += 1) {
      if (matrix[row][col] === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) penalty += runLength - 2;
        runColor = matrix[row][col];
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += runLength - 2;
  }

  for (let row = 0; row < size - 1; row += 1) {
    for (let col = 0; col < size - 1; col += 1) {
      const color = matrix[row][col];
      if (
        matrix[row][col + 1] === color &&
        matrix[row + 1][col] === color &&
        matrix[row + 1][col + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  const patternA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const patternB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matches = (values, offset, pattern) => {
    for (let i = 0; i < 11; i += 1) {
      if ((values[offset + i] ? 1 : 0) !== pattern[i]) return false;
    }
    return true;
  };
  for (let row = 0; row < size; row += 1) {
    for (let offset = 0; offset <= size - 11; offset += 1) {
      if (matches(matrix[row], offset, patternA) || matches(matrix[row], offset, patternB)) {
        penalty += 40;
      }
    }
  }
  for (let col = 0; col < size; col += 1) {
    const column = matrix.map((row) => row[col]);
    for (let offset = 0; offset <= size - 11; offset += 1) {
      if (matches(column, offset, patternA) || matches(column, offset, patternB)) {
        penalty += 40;
      }
    }
  }

  let dark = 0;
  for (const row of matrix) for (const cell of row) if (cell) dark += 1;
  const percent = (dark * 100) / (size * size);
  const darkPenalty = Math.floor(Math.abs(percent - 50) / 5) * 10;
  penalty += darkPenalty;

  return penalty;
}
