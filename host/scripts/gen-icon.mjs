import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const hostRoot = path.resolve(__dirname, '..');
const svgPath = path.resolve(hostRoot, '..', 'public', 'icon.svg');
const buildDir = path.join(hostRoot, 'build');

fs.mkdirSync(buildDir, { recursive: true });

const png256 = await sharp(svgPath).resize(256, 256).png().toBuffer();
fs.writeFileSync(path.join(buildDir, 'icon.png'), png256);

// Build a valid Windows ICO containing the 256x256 PNG
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: 1 = ICO
header.writeUInt16LE(1, 4); // count: 1 image
header.writeUInt8(0, 6);    // width: 0 means 256
header.writeUInt8(0, 7);    // height: 0 means 256
header.writeUInt8(0, 8);    // color palette
header.writeUInt8(0, 9);    // reserved
header.writeUInt16LE(1, 10); // color planes
header.writeUInt16LE(32, 12); // bits per pixel
header.writeUInt32LE(png256.length, 14); // image size
header.writeUInt32LE(22, 18); // image offset

fs.writeFileSync(path.join(buildDir, 'icon.ico'), Buffer.concat([header, png256]));
console.log('[host/gen-icon] Generated build/icon.png and build/icon.ico');
