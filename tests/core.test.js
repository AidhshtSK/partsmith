const C=require('../core.js');
const ev=fs=>C.evaluate(C.sanitizeModel({features:fs}));
const vol=b=>C.stats([b]).volume;
let fails=0;const chk=(name,ok,info)=>{if(!ok){fails++;console.log('FAIL',name,info??'')}};
const near=(a,b,t)=>Math.abs(a-b)<=t*Math.max(1,Math.abs(b));
// primitives
let b=ev([{type:'box',op:'new',p:{w:10,d:20,h:30}}])[0];chk('box vol',near(vol(b),6000,1e-6),vol(b));
b=ev([{type:'cylinder',op:'new',p:{d:20,h:10}}])[0];chk('cyl vol',near(vol(b),Math.PI*100*10,0.02),vol(b));
b=ev([{type:'sphere',op:'new',p:{d:20}}])[0];chk('sphere vol',near(vol(b),4/3*Math.PI*1000,0.05),vol(b));
b=ev([{type:'cone',op:'new',p:{d1:20,d2:0,h:30}}])[0];chk('cone vol',near(vol(b),Math.PI*100*30/3,0.03),vol(b));
b=ev([{type:'cone',op:'new',p:{d1:0,d2:20,h:30}}])[0];chk('inv cone vol',near(vol(b),Math.PI*100*30/3,0.03),vol(b));
b=ev([{type:'torus',op:'new',p:{D:40,d:10}}])[0];chk('torus vol',near(vol(b),2*Math.PI**2*20*25,0.05),vol(b));
b=ev([{type:'prism',op:'new',p:{pts:[[0,0],[0,10],[10,10],[10,0]],h:5}}])[0];chk('CW prism vol',near(vol(b),500,1e-6),vol(b));
b=ev([{type:'prism',op:'new',p:{pts:[[0,0],[20,0],[20,20],[10,5],[0,20]],h:5}}])[0];chk('concave prism vol',near(vol(b),(400-150)*5,1e-3),vol(b));
b=ev([{type:'prism',op:'new',p:{pts:[[0,0],[10,0],[20,0],[10,10]],h:5}}])[0];chk('collinear prism vol',near(vol(b),500,1e-3),vol(b));
// stacked coplanar union
b=ev([{type:'box',op:'new',p:{w:10,d:10,h:10},pos:[0,0,5]},{type:'box',op:'add',p:{w:10,d:10,h:10},pos:[0,0,15]}])[0];chk('stack vol',near(vol(b),2000,1e-6),vol(b));chk('stack shells',C.shells(b.polys)==1,C.shells(b.polys));
// side by side coplanar
b=ev([{type:'box',op:'new',p:{w:10,d:10,h:10}},{type:'box',op:'add',p:{w:10,d:10,h:10},pos:[10,0,0]}])[0];chk('side vol',near(vol(b),2000,1e-6),vol(b));
// cut through hole
b=ev([{type:'box',op:'new',p:{w:20,d:20,h:10}},{type:'cylinder',op:'cut',p:{d:10,h:10}}])[0];chk('flush hole vol',near(vol(b),4000-Math.PI*25*10,0.02),vol(b));
// cut removing everything
let bs=ev([{type:'box',op:'new',p:{w:10,d:10,h:10}},{type:'box',op:'cut',p:{w:20,d:20,h:20}}]);chk('full cut empty',bs.every(x=>!x.polys.length),bs.map(x=>x.polys.length));
// split outside bbox
bs=ev([{id:'a',type:'box',op:'new',p:{w:10,d:10,h:10}},{id:'s',type:'split',p:{a:2,at:100,target:'a'}}]);chk('split outside',bs.length==2&&near(vol(bs[0]),1000,1e-6),bs.map(vol));
// split mid
bs=ev([{id:'a',type:'box',op:'new',p:{w:10,d:10,h:10}},{id:'s',type:'split',p:{a:0,at:2,target:'a'}}]);chk('split mid',near(vol(bs[0]),700,1e-6)&&near(vol(bs[1]),300,1e-6),bs.map(vol));
// split with rotated box
bs=ev([{id:'a',type:'cylinder',op:'new',p:{d:10,h:40},rot:[0,90,0]},{id:'s',type:'split',p:{a:0,at:0,target:'a'}}]);chk('split rot cyl',near(vol(bs[0]),vol(bs[1]),0.01),bs.map(vol));
// split of a split
bs=ev([{id:'a',type:'box',op:'new',p:{w:30,d:10,h:10}},{id:'s',type:'split',p:{a:0,at:5,target:'a'}},{id:'t',type:'split',p:{a:0,at:-5,target:'a'}}]);chk('double split',bs.length==3&&bs.map(vol).every(v=>near(v,1000,1e-6)),bs.map(vol));
// split no target -> last
bs=ev([{id:'a',type:'box',op:'new',p:{w:10,d:10,h:10}},{id:'b',type:'box',op:'new',p:{w:10,d:10,h:10},pos:[50,0,0]},{id:'s',type:'split',p:{a:0,at:50}}]);chk('split default target',bs.length==3&&near(vol(bs[0]),1000,1e-6),bs.map(vol));
// cut after split only affects touched? (cuts apply to all bodies they overlap: by design) check hole spanning split
bs=ev([{id:'a',type:'box',op:'new',p:{w:20,d:10,h:10}},{id:'s',type:'split',p:{a:0,at:0,target:'a'}},{type:'cylinder',op:'cut',p:{d:4,h:20}}]);chk('cut spans split',near(vol(bs[0])+vol(bs[1]),2000-Math.PI*4*10,0.02),bs.map(vol));
// add first with op add
bs=ev([{type:'box',op:'add',p:{w:10,d:10,h:10}}]);chk('first add makes body',bs.length==1);
// cut first (nothing to cut)
bs=ev([{type:'box',op:'cut',p:{w:10,d:10,h:10}},{type:'box',op:'new',p:{w:5,d:5,h:5}}]);chk('cut before body',bs.length==1&&near(vol(bs[0]),125,1e-6),bs.map(vol));
// many small cuts batched (disjoint) : grid of holes
const fs=[{type:'box',op:'new',p:{w:100,d:100,h:5}}];for(let i=0;i<5;i++)for(let j=0;j<5;j++)fs.push({type:'cylinder',op:'cut',p:{d:4,h:10},pos:[-40+i*20,-40+j*20,0]});
b=ev(fs)[0];chk('hole grid',near(vol(b),50000-25*Math.PI*4*5,0.02),vol(b));
// touching-but-disjoint batched cuts (bbox touching) 
const fs2=[{type:'box',op:'new',p:{w:100,d:10,h:10}}];for(let i=0;i<5;i++)fs2.push({type:'box',op:'cut',p:{w:4,d:20,h:20},pos:[-40+i*4,0,0]});
b=ev(fs2)[0];chk('adjacent cuts',near(vol(b),10000-5*4*100,1e-3),vol(b));
// overlapping adds
const fs3=[{type:'box',op:'new',p:{w:10,d:10,h:10}}];for(let i=0;i<6;i++)fs3.push({type:'sphere',op:'add',p:{d:8},pos:[5,0,i*2-5]});
b=ev(fs3)[0];chk('overlapping adds shells',C.shells(b.polys)==1,C.shells(b.polys));
// mesh feature
C.meshes.set('mt',new Float32Array([0,0,0, 10,0,0, 0,10,0,  0,0,0, 0,0,10, 10,0,0,  0,0,0, 0,10,0, 0,0,10,  10,0,0, 0,0,10, 0,10,0]));
bs=ev([{type:'mesh',op:'new',p:{ref:'mt',s:2}}]);chk('mesh tetra vol',bs.length&&near(Math.abs(vol(bs[0])),8*1000/6,1e-6),bs.map(vol));
bs=ev([{type:'mesh',op:'new',p:{ref:'mt',s:1}},{type:'box',op:'cut',p:{w:4,d:4,h:4}}]);chk('mesh cut',bs.length&&vol(bs[0])>0&&vol(bs[0])<1000/6,bs.map(vol));
// rollback
bs=C.evaluate(C.sanitizeModel({rollback:1,features:[{type:'box',op:'new',p:{w:10,d:10,h:10}},{type:'box',op:'cut',p:{w:4,d:4,h:20}}]}));chk('rollback',near(vol(bs[0]),1000,1e-6));
// hidden first feature then add
bs=ev([{type:'box',op:'new',hidden:true,p:{w:10,d:10,h:10}},{type:'box',op:'add',p:{w:4,d:4,h:4},pos:[0,0,10]}]);chk('hidden base then add',bs.length==1&&near(vol(bs[0]),64,1e-6),bs.map(b=>[b.id,vol(b)]));
// exports

// print layout
try{const L=C.printLayout(ev([{id:'a',type:'box',op:'new',p:{w:10,d:10,h:10}},{id:'b',type:'cylinder',op:'new',p:{d:30,h:5},pos:[0,0,40]}]),{bed:[220,220]});console.log('layout ok',JSON.stringify(L).slice(0,200))}catch(e){fails++;console.log('FAIL layout',e.message)}
// fusion script python compiles
const big=C.sanitizeModel({name:'x"y\\\nz',features:[{id:'a',name:'A"\\\n',type:'box',op:'new',p:{w:10,d:10,h:10}},{id:'s',type:'split',p:{a:0,at:0,target:'a'}},{type:'prism',op:'add',p:{pts:[[0,0],[5,0],[0,5]],h:3}},{type:'torus',op:'cut',p:{D:10,d:2}}]});
C.fusionScript(big);
console.log('fails',fails);
// snap fit: pin on base, socket cut in lid with into -> pin survives
{const m=[{id:'base',type:'box',op:'new',p:{w:30,d:30,h:5},pos:[0,0,2.5]},{id:'pin',type:'cylinder',op:'add',p:{d:4,h:6},pos:[0,0,8]},
{id:'lid',type:'box',op:'new',p:{w:30,d:30,h:5},pos:[0,0,8]},{id:'sock',type:'cylinder',op:'cut',into:'lid',p:{d:4.4,h:6},pos:[0,0,8]}];
const bs=ev(m);chk('pin survives socket',near(vol(bs[0]),4500+Math.PI*4*6,0.02),bs.map(vol));chk('lid socket',near(vol(bs[1]),4500-Math.PI*4.84*5,0.02),bs.map(vol));
const own={};bs.forEach(b=>b.feats.forEach(f=>own[f]=b.id));const s=C.fusionScript(C.sanitizeModel({features:m}),own);console.log(s.split('\n').filter(l=>/b\.run/.test(l)).map(l=>l.slice(-30)).join('\n'));console.log('fails',fails)}
