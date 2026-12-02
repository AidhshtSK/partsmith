const SAMPLE = (() => {
  const bx = -34.29, by = -26.67; // Arduino Uno board corner, board centred on plate
  const holes = [[13.97, 2.54], [15.24, 50.8], [66.04, 7.62], [66.04, 35.56]];
  const f = [{ id: 'f1', name: 'Base plate', type: 'box', op: 'add', p: { w: 84, d: 66, h: 3 }, pos: [0, 0, 1.5], rot: [0, 0, 0] }];
  holes.forEach((h, i) => f.push({ id: 'f' + (2 + i), name: 'Standoff ' + (i + 1), type: 'cylinder', op: 'add', p: { d: 6.5, h: 6 }, pos: [bx + h[0], by + h[1], 6], rot: [0, 0, 0] }));
  holes.forEach((h, i) => f.push({ id: 'f' + (6 + i), name: 'M3 pilot ' + (i + 1), type: 'cylinder', op: 'cut', p: { d: 2.6, h: 20 }, pos: [bx + h[0], by + h[1], 5], rot: [0, 0, 0] }));
  [[-37, -28], [37, -28], [37, 28], [-37, 28]].forEach((c, i) => f.push({ id: 'f' + (10 + i), name: 'Mount hole ' + (i + 1), type: 'cylinder', op: 'cut', p: { d: 3.4, h: 10 }, pos: [c[0], c[1], 1.5], rot: [0, 0, 0] }));
  f.push({ id: 'f14', name: 'Cable slot', type: 'box', op: 'cut', p: { w: 30, d: 8, h: 10 }, pos: [0, -20, 1.5], rot: [0, 0, 0] });
  f.push({ id: 'f15', name: 'Dust cover', type: 'box', op: 'new', p: { w: 84, d: 66, h: 2 }, pos: [0, 0, 26], rot: [0, 0, 0] });
  f.push({ id: 'f16', name: 'Cover rim', type: 'box', op: 'add', p: { w: 84, d: 66, h: 14 }, pos: [0, 0, 18], rot: [0, 0, 0] });
  f.push({ id: 'f17', name: 'Cover hollow', type: 'box', op: 'cut', p: { w: 80, d: 62, h: 14.01 }, pos: [0, 0, 17.99], rot: [0, 0, 0] });
  return { name: 'Arduino Uno mount', features: f };
})();
if (typeof module !== 'undefined') module.exports = SAMPLE;
