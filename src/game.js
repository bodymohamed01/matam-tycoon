import * as THREE from 'three';

/* ================= game: customers, service, money ================= */
const DISHES = [
  { n: 'كباب مشوي', p: 42 }, { n: 'حمص بالطحينة', p: 18 }, { n: 'شاي مغربي', p: 12 },
  { n: 'طاجن لحم', p: 55 }, { n: 'كنافة', p: 26 }, { n: 'فلافل', p: 16 },
  { n: 'شوربة عدس', p: 14 }, { n: 'عصير ليمون', p: 10 }
];
const G = {
  dinars: 1240, pearls: 3, level: 3, xp: 0.62, served: 0,
  ratePerMin: 7.5, capHours: 8, lastSeen: Date.now()
};
const SAVE_KEY = 'matam-save-v1';

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) Object.assign(G, JSON.parse(raw));
  } catch (e) {}
}
function saveNow() {
  G.lastSeen = Date.now();
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(G)); } catch (e) {}
}

const $din = document.getElementById('dinars');
const $pearl = document.getElementById('pearls');
const $lvl = document.getElementById('lvl');
const $xp = document.getElementById('xpbar');
const $toast = document.getElementById('toast');
const $labels = document.getElementById('labels');
let toastTimer = 0;

function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
function paintHud() {
  if ($din) $din.textContent = fmt(G.dinars);
  if ($pearl) $pearl.textContent = G.pearls;
  if ($lvl) $lvl.textContent = G.level;
  if ($xp) $xp.style.width = Math.round(G.xp * 100) + '%';
}
function toast(msg, ms = 2800) {
  if (!$toast) return;
  $toast.textContent = msg;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), ms);
}
function addXp(v) {
  G.xp += v;
  while (G.xp >= 1) { G.xp -= 1; G.level++; G.pearls++; toast('مستوى جديد: ' + G.level); }
}

export function createGame({ spawn, camera, canvas, chairs }) {
  const floaters = [];
  const bubbles = [];
  const actors = [];
  const ACTOR_KEYS = ['mc/character_male_a', 'mc/character_male_d', 'mc/character_male_e',
                      'mc/character_female_a', 'mc/character_female_d'];
  const DOOR = { x: 0.9, z: 6.4 };
  const PASS = { x: 8.3, z: 3.0 };
  let waiter = null;
  let spawnTimer = 2.0;
  const MAX_ACTIVE = 4;
  const _v = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function floatText(x, y, z, text) {
    const el = document.createElement('div');
    el.className = 'float';
    el.textContent = text;
    $labels.appendChild(el);
    floaters.push({ el, pos: new THREE.Vector3(x, y, z), born: performance.now() });
  }

  function makeActor(key, h) {
    const obj = spawn(key, { x: -6, z: -6, fit: { w: h * 0.5, h, d: h * 0.5 } });
    obj.traverse(n => { n.userData.dyn = true; });
    obj.visible = false;
    const legs = [];
    obj.traverse(n => { if (/leg/i.test(n.name)) legs.push(n); });
    const a = { obj, legs, baseY: obj.position.y, walk: 0, state: 'off' };
    obj.userData.actor = a;
    return a;
  }

  function sitPose(a, seated) {
    a.legs.forEach(n => { n.rotation.x = seated ? -1.35 : 0; });
    a.obj.position.y = a.baseY - (seated ? 0.42 : 0);
  }
  function faceTo(obj, x, z) { obj.rotation.y = Math.atan2(x - obj.position.x, z - obj.position.z); }
  function lerpAngle(a, b, t) {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }
  function walkTo(a, x, z, speed, dt) {
    const dx = x - a.obj.position.x, dz = z - a.obj.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.09) return true;
    const step = Math.min(d, speed * dt);
    a.obj.position.x += (dx / d) * step;
    a.obj.position.z += (dz / d) * step;
    a.obj.rotation.y = lerpAngle(a.obj.rotation.y, Math.atan2(dx, dz), 0.2);
    a.walk += step * 7;
    a.obj.position.y = a.baseY + Math.abs(Math.sin(a.walk)) * 0.035;
    return false;
  }

  function freeChair() {
    const taken = new Set(actors.filter(a => a.chair).map(a => a.chair));
    const free = chairs.filter(c => !taken.has(c));
    return free.length ? free[Math.floor(Math.random() * free.length)] : null;
  }

  function makeBubble(a, dish) {
    const el = document.createElement('div');
    el.className = 'bubble';
    el.textContent = dish.n + ' · ' + dish.p + ' د';
    $labels.appendChild(el);
    const b = { el, actor: a };
    bubbles.push(b);
    return b;
  }

  function seatCustomer() {
    const idle = actors.find(a => a.state === 'off');
    if (!idle) return;
    const chair = freeChair();
    if (!chair) return;
    idle.state = 'enter';
    idle.chair = chair;
    idle.dish = DISHES[Math.floor(Math.random() * DISHES.length)];
    idle.assigned = false;
    idle.pay = 0;
    idle.obj.visible = true;
    idle.obj.position.set(DOOR.x, idle.baseY, DOOR.z);
    idle.obj.rotation.y = Math.PI / 2;
    idle.wait = 0;
    sitPose(idle, false);
  }

  function serve(a, instant) {
    if (!a || a.state !== 'waiting') return;
    a.state = 'eating';
    a.wait = 0;
    if (a.bubble) { a.bubble.el.remove(); a.bubble = null; }
    const tip = instant ? Math.round(a.dish.p * 0.25) : 0;
    a.pay = a.dish.p + tip;
    floatText(a.obj.position.x, a.obj.position.y + 1.9, a.obj.position.z, instant ? 'خدمة سريعة!' : 'وصل الطلب');
  }

  function payCustomer(a) {
    G.dinars += a.pay || 0;
    G.served++;
    addXp(0.09);
    floatText(a.obj.position.x, a.obj.position.y + 1.4, a.obj.position.z, '+' + fmt(a.pay) + ' د');
    paintHud();
    a.state = 'leaving';
    a.wait = 0;
    if (a.chair) a.chair = null;
  }

  function onTap(ev) {
    const t = ev.touches ? ev.touches[0] : ev;
    ndc.x = (t.clientX / window.innerWidth) * 2 - 1;
    ndc.y = -(t.clientY / window.innerHeight) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    const waiting = actors.filter(a => a.state === 'waiting' && a.obj.visible);
    const hits = ray.intersectObjects(waiting.map(a => a.obj), true);
    if (!hits.length) return;
    let o = hits[0].object;
    while (o && !o.userData.actor) o = o.parent;
    if (o && o.userData.actor) serve(o.userData.actor, true);
  }

  function update(dt) {
    spawnTimer -= dt;
    const active = actors.filter(a => a.state !== 'off').length;
    if (spawnTimer <= 0 && active < MAX_ACTIVE) {
      seatCustomer();
      spawnTimer = 4 + Math.random() * 3.5;
    }

    for (const a of actors) {
      if (a.state === 'off') continue;
      a.wait += dt;
      if (a.state === 'enter') {
        const c = a.chair;
        if (!c) { a.state = 'off'; continue; }
        if (walkTo(a, c.x, c.z, 1.25, dt)) {
          a.state = 'waiting';
          a.wait = 0;
          faceTo(a.obj, c.tx, c.tz);
          sitPose(a, true);
          a.bubble = makeBubble(a, a.dish);
        }
      } else if (a.state === 'waiting') {
        if (a.bubble && a.wait > 9) a.bubble.el.classList.add('hot');
        if (a.wait > 28) {
          a.state = 'leaving'; a.wait = 0; a.assigned = false;
          if (a.bubble) { a.bubble.el.remove(); a.bubble = null; }
          if (a.chair) a.chair = null;
        }
      } else if (a.state === 'eating') {
        if (a.wait > 3.2) payCustomer(a);
      } else if (a.state === 'leaving') {
        sitPose(a, false);
        if (walkTo(a, DOOR.x, DOOR.z, 1.35, dt) || a.wait > 16) {
          a.state = 'off';
          a.obj.visible = false;
          a.obj.position.set(-6, a.baseY, -6);
          if (a.bubble) { a.bubble.el.remove(); a.bubble = null; }
        }
      }
    }

    if (waiter) {
      if (waiter.state === 'idle') {
        const target = actors.find(a => a.state === 'waiting' && !a.assigned);
        if (target) { target.assigned = true; waiter.target = target; waiter.state = 'going'; }
        else walkTo(waiter, PASS.x, PASS.z, 1.1, dt);
      } else if (waiter.state === 'going' && waiter.target) {
        const t = waiter.target;
        const ok = walkTo(waiter, t.obj.position.x + 0.45, t.obj.position.z + 0.45, 1.55, dt);
        if (ok || t.state !== 'waiting') {
          serve(t, false);
          t.assigned = false;
          waiter.state = 'idle';
          waiter.target = null;
        }
      }
    }
  }

  function updateLabels() {
    for (const b of bubbles) {
      const a = b.actor;
      if (!a.obj.visible || a.state !== 'waiting') { b.el.style.display = 'none'; continue; }
      b.el.style.display = '';
      _v.set(a.obj.position.x, a.obj.position.y + 1.95, a.obj.position.z).project(camera);
      b.el.style.left = ((_v.x * 0.5 + 0.5) * window.innerWidth) + 'px';
      b.el.style.top = ((-_v.y * 0.5 + 0.5) * window.innerHeight) + 'px';
    }
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      _v.copy(f.pos).project(camera);
      f.el.style.left = ((_v.x * 0.5 + 0.5) * window.innerWidth) + 'px';
      f.el.style.top = ((-_v.y * 0.5 + 0.5) * window.innerHeight) + 'px';
      if (performance.now() - f.born > 1100) { f.el.remove(); floaters.splice(i, 1); }
    }
  }

  function idleEarnings() {
    const away = Math.max(0, (Date.now() - (G.lastSeen || Date.now())) / 1000);
    const capped = Math.min(away, G.capHours * 3600);
    if (capped < 90) return;
    const earn = Math.floor((capped / 60) * G.ratePerMin * (1 + G.level * 0.05));
    if (earn <= 0) return;
    G.dinars += earn;
    paintHud();
    const mins = Math.round(capped / 60);
    const label = mins >= 60 ? Math.floor(mins / 60) + ' ساعة' : mins + ' دقيقة';
    toast('كنت بعيد ' + label + ' — كسبت ' + fmt(earn) + ' دينار', 4200);
  }

  function init() {
    loadSave();
    paintHud();
    ACTOR_KEYS.forEach(k => actors.push(makeActor(k, 1.66 + Math.random() * 0.08)));
    waiter = makeActor('mc/character_female_b', 1.7);
    waiter.obj.visible = true;
    waiter.obj.position.set(PASS.x, waiter.baseY, PASS.z);
    waiter.obj.rotation.y = Math.PI;
    waiter.state = 'idle';
    canvas.addEventListener('pointerdown', onTap);
    // two customers already seated when the game opens
    for (let i = 0; i < 2; i++) seatCustomer();
    for (const a of actors) {
      if (a.state === 'enter' && a.chair) {
        a.obj.position.set(a.chair.x, a.baseY, a.chair.z);
        faceTo(a.obj, a.chair.tx, a.chair.tz);
        sitPose(a, true);
        a.state = 'waiting';
        a.wait = 0;
        a.bubble = makeBubble(a, a.dish);
      }
    }
    idleEarnings();
    setInterval(saveNow, 5000);
    window.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  }

  return { init, update, updateLabels, state: G, actors, waiterRef: () => waiter, serveAll: () => actors.forEach(a => serve(a, true)) };
}
