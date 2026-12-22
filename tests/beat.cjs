// 5 s: a bass hit every 0.5 s and a hi-hat-like noise burst halfway between
const fs=require('fs'),sr=44100,n=sr*5,b=Buffer.alloc(44+n*2);b.write('RIFF',0);b.writeUInt32LE(36+n*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);
let p=0,q=0;for(let i=0;i<n;i++){const t=i/sr%.5,u=(i/sr+.25)%.5,w=Math.random()*2-1,h=w-2*p+q;q=p;p=w;b.writeInt16LE(Math.round(9000*Math.sin(2*Math.PI*110*t)*Math.exp(-t*14)+3500*h*Math.exp(-u*16)),44+i*2)}
fs.writeFileSync(process.argv[2],b);
