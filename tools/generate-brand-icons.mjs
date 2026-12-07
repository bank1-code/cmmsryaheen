// Render the checked-in vector wordmark at every installed-app size.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
const source = new URL('../client/public/icons/ryaheen.svg', import.meta.url);
for (const size of [72,96,128,144,152,192,384,512]) {
  await sharp(await fs.readFile(source)).resize(size,size).png().toFile(fileURLToPath(new URL(`../client/public/icons/icon-${size}x${size}.png`, import.meta.url)));
}
const sizes=[16,32,48];
const pngs=await Promise.all(sizes.map(async size=>sharp(await fs.readFile(source)).resize(size,size).png().toBuffer()));
const header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
let offset=header.length;
pngs.forEach((png,i)=>{const p=6+i*16;header[p]=sizes[i];header[p+1]=sizes[i];header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);header.writeUInt32LE(png.length,p+8);header.writeUInt32LE(offset,p+12);offset+=png.length;});
await fs.writeFile(new URL('../client/public/favicon.ico',import.meta.url),Buffer.concat([header,...pngs]));
console.log('Rendered 8 ryaheen icons and a multi-size favicon.');
