const fs = require('fs'), path = require('path'), P = f => path.join(__dirname, f);
let h = fs.readFileSync(P('shell.html'), 'utf8');
const ins = (k, f) => { const s = fs.readFileSync(P(f), 'utf8').replace(/<\/script/gi, '<\\/script'); h = h.replace('/*' + k + '*/', () => s); };
ins('CORE', 'core.js'); ins('DRAW', 'drawing.js'); ins('SAMPLE', 'sample.js'); ins('APP', 'app.js'); fs.writeFileSync(P('index.html'), h);
for (const f of ['core.js', 'drawing.js', 'app.js']) new Function(fs.readFileSync(P(f), 'utf8')); console.log('ok');
