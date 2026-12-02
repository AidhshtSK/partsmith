const fs=require('fs');let h=fs.readFileSync('shell.html','utf8');
const ins=(k,f)=>{const s=fs.readFileSync(f,'utf8').replace(/<\/script/gi,'<\\/script');h=h.replace('/*'+k+'*/',()=>s)};
ins('CORE','core.js');ins('DRAW','drawing.js');ins('SAMPLE','sample.js');ins('APP','app.js');fs.writeFileSync('index.html',h);
for(const f of ['core.js','drawing.js','app.js']) new Function(fs.readFileSync(f,'utf8'));console.log('ok');
