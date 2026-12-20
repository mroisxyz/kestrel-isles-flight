// The heads-up display and the lit instrument panel, drawn on a 2D canvas over the 3D view.

const GREEN = '#7dffb0';
const AMBER = '#ffc24a';

function text(ctx, s, x, y, size, color = GREEN, align = 'center', weight = 600) {
  ctx.save();
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  ctx.restore();
}

function headingTape(ctx, w, hdg) {
  const cx = w / 2, y = 34, span = 70, width = 420;
  ctx.save();
  ctx.fillStyle = 'rgba(5,20,15,0.45)';
  ctx.fillRect(cx - width / 2, y - 22, width, 44);
  ctx.beginPath();
  ctx.rect(cx - width / 2, y - 22, width, 44);
  ctx.clip();
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2;
  for (let d = Math.floor(hdg - span / 2); d <= hdg + span / 2; d++) {
    if (d % 5) continue;
    const x = cx + ((d - hdg) / span) * width;
    const major = d % 10 === 0;
    ctx.beginPath();
    ctx.moveTo(x, y + 20);
    ctx.lineTo(x, y + (major ? 8 : 14));
    ctx.stroke();
    if (major) {
      const n = ((d % 360) + 360) % 360;
      const lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] ?? String(n / 10).padStart(2, '0');
      text(ctx, lab, x, y + 2, lab.length === 1 ? 17 : 13, lab.length === 1 ? AMBER : GREEN);
    }
  }
  ctx.restore();
  ctx.fillStyle = GREEN;
  ctx.beginPath();
  ctx.moveTo(cx, y + 24);
  ctx.lineTo(cx - 7, y + 33);
  ctx.lineTo(cx + 7, y + 33);
  ctx.fill();
  text(ctx, `HDG ${String(Math.round(hdg) % 360).padStart(3, '0')}°`, cx, y + 52, 15);
}

function valueBox(ctx, x, y, label, value, unit, align) {
  ctx.fillStyle = 'rgba(5,20,15,0.5)';
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - 62, y - 30, 124, 60, 8);
  ctx.fill();
  ctx.stroke();
  text(ctx, label, x, y - 12, 12, GREEN);
  text(ctx, value, x, y + 14, 26, '#ffffff', 'center', 700);
  text(ctx, unit, x + (align === 'left' ? -50 : 50), y + 25, 10, GREEN, align);
}

function pitchLadder(ctx, w, h, pitch, roll, fov) {
  const cx = w / 2, cy = h / 2 - 30, ppd = h / fov;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-roll * Math.PI) / 180);
  ctx.beginPath();
  ctx.rect(-170, -150, 340, 300);
  ctx.clip();
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2;
  for (let p = -40; p <= 40; p += 10) {
    const y = (pitch - p) * ppd;
    const half = p === 0 ? 150 : 60;
    ctx.setLineDash(p < 0 ? [8, 6] : []);
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.lineTo(-22, y);
    ctx.moveTo(22, y);
    ctx.lineTo(half, y);
    ctx.stroke();
    if (p !== 0) {
      text(ctx, String(p), -half - 16, y + 4, 11);
      text(ctx, String(p), half + 16, y + 4, 11);
    }
  }
  ctx.setLineDash([]);
  ctx.restore();
  // boresight
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - 40, cy);
  ctx.lineTo(cx - 14, cy);
  ctx.lineTo(cx - 7, cy + 8);
  ctx.moveTo(cx + 40, cy);
  ctx.lineTo(cx + 14, cy);
  ctx.lineTo(cx + 7, cy + 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.stroke();
}

function gauge(ctx, x, y, r, label, draw) {
  ctx.save();
  const grad = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
  grad.addColorStop(0, '#1e2938');
  grad.addColorStop(1, '#05080c');
  ctx.shadowColor = 'rgba(110,215,255,0.65)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#9aa8b8';
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(20,28,38,0.85)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(x, y, r - 2.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r - 3.2, 0, Math.PI * 2);
  ctx.clip();
  draw();
  // subtle curved instrument glass glare
  const glare = ctx.createLinearGradient(x - r, y - r, x + r * 0.4, y + r * 0.2);
  glare.addColorStop(0, 'rgba(255,255,255,0.22)');
  glare.addColorStop(0.45, 'rgba(255,255,255,0.04)');
  glare.addColorStop(0.5, 'rgba(255,255,255,0)');
  ctx.fillStyle = glare;
  ctx.beginPath();
  ctx.arc(x, y - r * 0.12, r * 0.98, Math.PI * 1.05, Math.PI * 1.95);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.restore();
  text(ctx, label, x, y + r + 14, 10, '#bfe4ff');
}

function dial(ctx, x, y, r, ticks, major, value, max, unit, digits) {
  ctx.strokeStyle = '#e8f4ff';
  for (let i = 0; i <= ticks; i++) {
    const a = -Math.PI * 1.25 + (i / ticks) * Math.PI * 1.5 * (max === 'full' ? 4 / 3 : 1);
    const m = i % major === 0;
    ctx.lineWidth = m ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * (r - 4), y + Math.sin(a) * (r - 4));
    ctx.lineTo(x + Math.cos(a) * (r - (m ? 13 : 8)), y + Math.sin(a) * (r - (m ? 13 : 8)));
    ctx.stroke();
  }
  text(ctx, digits, x, y + r * 0.45, 13, '#ffffff', 'center', 700);
  text(ctx, unit, x, y - r * 0.32, 9, '#9fd8ff');
  const a = -Math.PI * 1.25 + value * Math.PI * 1.5 * (max === 'full' ? 4 / 3 : 1);
  ctx.strokeStyle = '#ffb347';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(a) * (r - 10), y + Math.sin(a) * (r - 10));
  ctx.stroke();
  ctx.fillStyle = '#ddd';
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

function instrumentPanel(ctx, w, h, s, cockpit) {
  const r = cockpit ? 46 : 38;
  const panelH = r * 2 + 46;
  const pw = r * 2 * 5 + 150;
  const px = w / 2 - pw / 2, py = h - panelH - 8;
  ctx.save();
  if (cockpit) {
    const g = ctx.createLinearGradient(0, py - 30, 0, h);
    g.addColorStop(0, '#2a2f37');
    g.addColorStop(1, '#14171c');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, py + 10);
    ctx.quadraticCurveTo(w / 2, py - 60, w, py + 10);
    ctx.lineTo(w, h);
    ctx.fill();
    // canopy frame
    ctx.strokeStyle = '#1a1d22';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(w * 0.08, py);
    ctx.lineTo(w * 0.24, 0);
    ctx.moveTo(w * 0.92, py);
    ctx.lineTo(w * 0.76, 0);
    ctx.stroke();
    ctx.lineWidth = 30;
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(w, 8);
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(10,14,20,0.72)';
    ctx.strokeStyle = 'rgba(140,200,255,0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, panelH, 14);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  const y = py + r + 12;
  let x = px + 30 + r;
  const step = r * 2 + 28;
  const kt = s.speed * 1.944;
  gauge(ctx, x, y, r, 'AIRSPEED', () => dial(ctx, x, y, r, 20, 4, Math.min(kt, 200) / 200, 1, 'KT', String(Math.round(kt))));
  x += step;
  gauge(ctx, x, y, r, 'ATTITUDE', () => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((-s.roll * Math.PI) / 180);
    const off = s.pitch * (r / 40);
    ctx.fillStyle = '#2f7fd0';
    ctx.fillRect(-r * 2, -r * 2 + off, r * 4, r * 2);
    ctx.fillStyle = '#8a5a2b';
    ctx.fillRect(-r * 2, off, r * 4, r * 2);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-r, off);
    ctx.lineTo(r, off);
    for (const p of [-20, -10, 10, 20]) {
      ctx.moveTo(-r * 0.25, off - p * (r / 40));
      ctx.lineTo(r * 0.25, off - p * (r / 40));
    }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#ffb347';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.55, y);
    ctx.lineTo(x - r * 0.15, y);
    ctx.lineTo(x, y + 6);
    ctx.lineTo(x + r * 0.15, y);
    ctx.lineTo(x + r * 0.55, y);
    ctx.stroke();
  });
  x += step;
  const ft = s.altitude * 3.281;
  gauge(ctx, x, y, r, 'ALTIMETER', () => dial(ctx, x, y, r, 10, 1, (ft % 1000) / 1000, 'full', 'FT', String(Math.round(ft))));
  x += step;
  gauge(ctx, x, y, r, 'HEADING', () => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((-s.heading * Math.PI) / 180);
    for (let d = 0; d < 360; d += 30) {
      ctx.save();
      ctx.rotate((d * Math.PI) / 180);
      ctx.strokeStyle = '#e8f4ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -r + 4);
      ctx.lineTo(0, -r + 12);
      ctx.stroke();
      const lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] ?? String(d / 10);
      text(ctx, lab, 0, -r + 24, d % 90 ? 9 : 12, d % 90 ? '#e8f4ff' : AMBER, 'center', 700);
      ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#ffb347';
    ctx.beginPath();
    ctx.moveTo(x, y - 12);
    ctx.lineTo(x - 7, y + 10);
    ctx.lineTo(x + 7, y + 10);
    ctx.fill();
  });
  x += step;
  const fpm = s.vs * 196.85;
  gauge(ctx, x, y, r, 'VERT SPEED', () => dial(ctx, x, y, r, 12, 3, Math.max(0, Math.min(1, 0.5 + fpm / 4000)), 1, 'FPM', String(Math.round(fpm / 10) * 10)));
  // throttle and flaps
  x += r + 26;
  const th = r * 2;
  ctx.fillStyle = '#0a0d12';
  ctx.fillRect(x - 9, y - r, 18, th);
  const tg = ctx.createLinearGradient(0, y + r, 0, y - r);
  tg.addColorStop(0, '#3cff8a');
  tg.addColorStop(1, '#ffcf3c');
  ctx.fillStyle = tg;
  ctx.shadowColor = '#3cff8a';
  ctx.shadowBlur = 8;
  ctx.fillRect(x - 7, y + r - th * s.throttle, 14, th * s.throttle);
  ctx.shadowBlur = 0;
  text(ctx, 'THR', x, y + r + 14, 10, '#9fd8ff');
  text(ctx, `${Math.round(s.throttle * 100)}%`, x, y - r - 6, 11, '#ffffff');
  text(ctx, s.flaps ? 'FLAPS' : '', x, y + r + 26, 9, AMBER);
}

function minimap(ctx, w, s, map) {
  const R = 78, cx = w - R - 18, cy = R + 18;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = '#0b1622';
  ctx.fill();
  ctx.clip();
  const scale = (R * 2) / 5200;
  const toMap = (x, z) => [cx + x * scale, cy + z * scale];
  const half = 3600 * scale;
  ctx.globalAlpha = 0.9;
  ctx.drawImage(map, cx - half, cy - half, half * 2, half * 2);
  ctx.globalAlpha = 1;
  // runway
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(...toMap(0, -620));
  ctx.lineTo(...toMap(0, 620));
  ctx.stroke();
  // rings
  s.rings.forEach((r, i) => {
    if (i < s.nextRing) return;
    const [mx, my] = toMap(r.pos[0], r.pos[2]);
    ctx.fillStyle = i === s.nextRing ? '#ff8a1c' : '#ffd84a';
    ctx.beginPath();
    ctx.arc(mx, my, i === s.nextRing ? 5 : 3, 0, Math.PI * 2);
    ctx.fill();
  });
  const [px, py] = toMap(s.plane.pos[0], s.plane.pos[2]);
  ctx.translate(px, py);
  ctx.rotate((s.heading * Math.PI) / 180);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(6, 6);
  ctx.lineTo(0, 3);
  ctx.lineTo(-6, 6);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  text(ctx, 'N', cx, cy - R + 14, 12, AMBER);
}

function missionPanel(ctx, s) {
  ctx.fillStyle = 'rgba(5,20,15,0.5)';
  ctx.beginPath();
  ctx.roundRect(16, 14, 230, 104, 10);
  ctx.fill();
  text(ctx, 'KESTREL ISLES RALLY', 30, 36, 13, AMBER, 'left', 700);
  text(ctx, `RINGS  ${s.nextRing} / ${s.rings.length}`, 30, 60, 17, '#ffffff', 'left', 700);
  const t = s.time;
  text(ctx, `TIME   ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, 30, 82, 15, GREEN, 'left');
  const target = s.nextRing < s.rings.length ? `NEXT RING  ${Math.round(s.nextDist)} m` : 'LAND ON RWY 36';
  text(ctx, target, 30, 104, 13, s.nextRing < s.rings.length ? GREEN : AMBER, 'left', 700);
}

/** Arrow toward the next ring (or runway) at the edge of the boresight circle. */
function guideArrow(ctx, w, h, s) {
  if (s.guide == null) return;
  const cx = w / 2, cy = h / 2 - 30;
  const [gx, gy, ahead] = s.guide;
  const dx = gx - cx, dy = gy - cy;
  const inside = ahead && Math.abs(dx) < w * 0.42 && Math.abs(dy) < h * 0.35;
  ctx.save();
  if (inside) {
    const s2 = 28, c2 = 9;
    ctx.strokeStyle = '#ff9422';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(gx - s2, gy - s2 + c2); ctx.lineTo(gx - s2, gy - s2); ctx.lineTo(gx - s2 + c2, gy - s2);
    ctx.moveTo(gx + s2 - c2, gy - s2); ctx.lineTo(gx + s2, gy - s2); ctx.lineTo(gx + s2, gy - s2 + c2);
    ctx.moveTo(gx + s2, gy + s2 - c2); ctx.lineTo(gx + s2, gy + s2); ctx.lineTo(gx + s2 - c2, gy + s2);
    ctx.moveTo(gx - s2 + c2, gy + s2); ctx.lineTo(gx - s2, gy + s2); ctx.lineTo(gx - s2, gy + s2 - c2);
    ctx.stroke();
    text(ctx, `${Math.round(s.nextDist)} m`, gx, gy + 44, 12, '#ffb048', 'center', 700);
  } else {
    const a = Math.atan2(ahead ? dy : -dy, ahead ? dx : -dx);
    ctx.translate(cx + Math.cos(a) * 120, cy + Math.sin(a) * 120);
    ctx.rotate(a);
    ctx.fillStyle = '#ff8a1c';
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-8, -10);
    ctx.lineTo(-8, 10);
    ctx.fill();
  }
  ctx.restore();
}

export function drawHUD(ctx, w, h, s, map) {
  ctx.clearRect(0, 0, w, h);
  if (s.screen === 'title') return drawTitle(ctx, w, h, s);
  pitchLadder(ctx, w, h, s.pitch, s.roll, s.fov);
  headingTape(ctx, w, s.heading);
  valueBox(ctx, w / 2 - 240, h / 2 - 30, 'SPEED', String(Math.round(s.speed * 1.944)), 'KT', 'left');
  valueBox(ctx, w / 2 + 240, h / 2 - 30, 'ALTITUDE', String(Math.round(s.altitude * 3.281)), 'FT', 'right');
  text(ctx, `AGL ${Math.round(Math.max(0, s.agl) * 3.281)} ft`, w / 2 + 240, h / 2 + 16, 12, GREEN);
  guideArrow(ctx, w, h, s);
  missionPanel(ctx, s);
  minimap(ctx, w, s, map);
  instrumentPanel(ctx, w, h, s, s.view === 'cockpit');
  const warn = s.stall ? 'STALL' : s.agl < 60 && s.vs < -8 && !s.grounded ? 'PULL UP' : s.outOfBounds ? 'RETURN TO THE ISLES' : '';
  if (warn && (s.blink || s.shot)) text(ctx, warn, w / 2, h / 2 + 70, 30, '#ff4a3a', 'center', 800);
  if (s.flash > 0) text(ctx, s.flashText, w / 2, h / 2 - 120, 34, AMBER, 'center', 800);
  if (s.screen === 'over') drawResult(ctx, w, h, s);
}

function drawTitle(ctx, w, h, s) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(4,12,24,0.88)');
  g.addColorStop(0.55, 'rgba(4,12,24,0.35)');
  g.addColorStop(1, 'rgba(4,12,24,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const x = 70;
  text(ctx, 'KESTREL ISLES', x, h * 0.26, 64, '#ffffff', 'left', 800);
  text(ctx, 'RING RALLY', x + 4, h * 0.26 + 46, 32, AMBER, 'left', 700);
  text(ctx, 'Thread eight sky gates around the archipelago, then grease the landing on runway 36.', x + 4, h * 0.26 + 84, 16, '#cfe6ff', 'left', 500);
  const rows = [['W / S', 'pitch down / up'], ['A / D', 'roll left / right'], ['Q / E', 'rudder'], ['SHIFT / CTRL', 'throttle (or mouse wheel)'], ['F  B', 'flaps  wheel brakes'], ['C', 'chase / cockpit view'], ['Right-drag', 'fly with the mouse']];
  rows.forEach(([k, v], i) => {
    const y = h * 0.26 + 130 + i * 28;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.roundRect(x, y - 18, 120, 24, 5);
    ctx.fill();
    text(ctx, k, x + 60, y, 13, '#ffffff', 'center', 700);
    text(ctx, v, x + 136, y, 14, '#cfe6ff', 'left', 500);
  });
  const y = h * 0.26 + 130 + rows.length * 28 + 26;
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.roundRect(x, y - 24, 260, 40, 20);
  ctx.fill();
  text(ctx, 'PRESS ENTER OR CLICK TO FLY', x + 130, y + 2, 15, '#1a1205', 'center', 800);
  if (s.best) text(ctx, `Best score ${s.best}`, x + 280, y + 2, 15, '#cfe6ff', 'left', 600);
}

function drawResult(ctx, w, h, s) {
  ctx.fillStyle = 'rgba(4,10,20,0.55)';
  ctx.fillRect(0, 0, w, h);
  const bw = 440, bh = 300, x = w / 2 - bw / 2, y = h / 2 - bh / 2 - 60;
  ctx.fillStyle = 'rgba(10,18,30,0.92)';
  ctx.strokeStyle = s.result.ok ? AMBER : '#ff4a3a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, 16);
  ctx.fill();
  ctx.stroke();
  text(ctx, s.result.title, w / 2, y + 54, 38, s.result.ok ? AMBER : '#ff6a5a', 'center', 800);
  text(ctx, s.result.sub, w / 2, y + 84, 15, '#cfe6ff', 'center', 500);
  s.result.lines.forEach(([k, v], i) => {
    text(ctx, k, x + 50, y + 124 + i * 28, 16, '#9fd8ff', 'left', 600);
    text(ctx, v, x + bw - 50, y + 124 + i * 28, 16, '#ffffff', 'right', 700);
  });
  text(ctx, `SCORE ${s.result.score}`, w / 2, y + bh - 26, 26, '#ffffff', 'center', 800);
  text(ctx, 'Press R to fly again', w / 2, y + bh + 30, 16, '#cfe6ff', 'center', 600);
}
