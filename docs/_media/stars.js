// stars.js: a star for the draw dialect, written star center radius [points].

export function install(host) {
  const { K } = host.core;
  host.draw.extend({
    name: 'stars',
    commands: {
      star: {
        form: 'star center radius [points]',
        read(at) {
          let i = at.i;
          const c = at.d[i];
          if (c === undefined || c.t !== K.Pair) throw new host.draw.DrawError('draw: star is written star center radius [points]');
          i++;
          const r = host.core.number(at.d[i]);
          if (r === null) throw new host.draw.DrawError('draw: star is written star center radius [points]');
          i++;
          const n = host.core.number(at.d[i]) ?? 5;
          if (host.core.number(at.d[i]) !== null) i++;
          const cx = c.x * at.spread.x, cy = c.y * at.spread.y;
          const ps = [];
          for (let k = 0; k < 2 * n; k++) {
            const a = (Math.PI * k) / n - Math.PI / 2, d = k % 2 === 0 ? r : r / 2;
            ps.push([cx + d * Math.cos(a), cy + d * Math.sin(a)]);
          }
          at.into.push(host.draw.svgEl('polygon', { points: ps.map(p => p.join(',')).join(' '), ...at.paint(true, ps) }));
          return i;
        },
      },
    },
  });
}
