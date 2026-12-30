/* 縦スライドで項目を切り替える表示（バーティカル・テキスト・ローテーター）
   ・一定時間ごとに、表示中の項目が上へ抜けながら消え、次の項目が下から上がってきて定位置に収まる
     （最後の項目の次は最初の項目。いつも「下から上へ」なので、ループでも巻き戻らない）
   ・マウスを乗せている間・タブが裏に回っている間は止め、戻ったら残りの時間から再開する
     （マウスを10秒動かさなければ、乗せたままでも動き出す。置きっぱなしのマウスでずっと止まらないように）
   ・check() を1秒ごとに呼ぶと、止まったままになっていないかを確かめて動かし直す
   ・中身の作り方（render）と項目の配列は外から渡す。項目はいつでも差し替えられる（setItems）
   ・自動で切り替えない使い方もできる（interval: 0 にして、next() を外から呼ぶ）

   使い方：
     const r = new Rotator(el, { interval: 5000, render: (item, node) => { node.textContent = item.text; } });
     r.setItems([{ text: '日経平均 …' }, { text: 'TOPIX …' }]);
     r.refresh();   // 表示中の項目の中身だけを描き直す（数値の更新など。動かさない）
     r.next();      // 次の項目へ（自動の切り替えも、ここから数え直す）
   見た目（動き・位置）は CSS の .rot-* で決める。 */
const HOVER_MS = 10e3; // マウスを動かさずに乗せたままのとき、止めておく長さ
export class Rotator {
  constructor(el, { interval = 5000, render, duration = 700 } = {}) {
    this.el = el;
    this.render = render || ((item, node) => { node.textContent = String(item); });
    this.interval = interval;
    this.baseDuration = duration;
    this.duration = duration;
    this.items = [];
    this.index = -1;
    this.cur = null;
    this.timer = null;
    this.dueAt = 0;        // 次に切り替える時刻
    this.left = 0;         // 止めたときの残り時間
    this.holds = new Set(); // 止めている理由（hover・hidden・外から）
    el.classList.add('rot');
    this.fitDuration();
    // マウスを乗せたら止める（タッチの「乗せた扱い」では止めない：指を離した後も止まったままにならないように）
    this.hoverAt = 0;
    const hover = (e) => { if (e.pointerType !== 'mouse') return; this.hoverAt = Date.now(); if (!this.holds.has('hover')) this.hold('hover'); };
    el.addEventListener('pointerenter', hover);
    el.addEventListener('pointermove', hover);
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.release('hover'); });
    this.onVis = () => (document.hidden ? this.hold('hidden') : this.release('hidden'));
    document.addEventListener('visibilitychange', this.onVis);
    if (document.hidden) this.holds.add('hidden');
  }

  // 項目を差し替える。表示中の項目が新しい配列にもあれば、その位置から続ける
  setItems(items, keyOf = (x) => x) {
    const curKey = this.items[this.index] !== undefined ? keyOf(this.items[this.index]) : undefined;
    this.items = items.slice();
    const i = curKey === undefined ? -1 : this.items.findIndex((x) => keyOf(x) === curKey);
    this.el.hidden = !this.items.length;
    if (!this.items.length) { this.clear(); return; }
    if (i >= 0) { this.index = i; this.refresh(); this.schedule(); return; }
    this.index = -1;
    this.clear();
    this.show(0, false);
  }

  setInterval(ms) {
    if (ms === this.interval) return; // 同じ間隔なら数え直さない（値の更新のたびに切り替えが遅れないように）
    this.interval = ms;
    this.fitDuration();
    this.schedule();
  }

  // 動きの長さ：間隔が短いとき（1〜2秒など）は、動きが重ならないよう間隔の4割までに縮める（最短0.25秒）
  fitDuration() {
    const ms = this.interval ? Math.max(250, Math.min(this.baseDuration, this.interval * 0.4)) : this.baseDuration;
    this.duration = ms;
    this.el.style.setProperty('--rot-dur', `${ms}ms`);
  }

  // 表示中の項目の中身だけを描き直す（数値が変わったときなど）
  refresh() {
    if (this.cur && this.items[this.index] !== undefined) this.paint(this.items[this.index], this.cur);
  }

  next() {
    if (!this.items.length) return;
    this.show((this.index + 1) % this.items.length, this.items.length > 1);
  }

  // 一時停止・再開（理由ごと。全部の理由が外れたら、残りの時間から再開）
  hold(reason) {
    if (!this.holds.size && this.timer) this.left = Math.max(0, this.dueAt - Date.now());
    this.holds.add(reason);
    clearTimeout(this.timer);
    this.timer = null;
  }
  release(reason) {
    if (!this.holds.delete(reason) || this.holds.size) return;
    this.schedule(Math.min(this.left || this.interval, this.interval)); // 止めている間に時計が変わっても、間隔より長く待たない
  }

  /* 止まったままになっていないかを確かめる（1秒ごとに呼ぶ）。
     「止める」「再開する」はブラウザからの知らせ（マウスが離れた・画面に戻った）で切り替えるが、知らせが来ないことがある
     （端末の復帰直後、表示位置が変わったとき、マウスを乗せたまま離席したとき など）。今の実際の状態に合わせ直す */
  check(now = Date.now()) {
    if (document.hidden) { if (!this.holds.has('hidden')) this.hold('hidden'); } else if (this.holds.has('hidden')) this.release('hidden');
    if (this.holds.has('hover') && (Math.abs(now - this.hoverAt) > HOVER_MS || !this.el.matches(':hover'))) this.release('hover');
    if (!this.interval || this.items.length < 2 || this.holds.size) return;
    if (!this.timer || now - this.dueAt > 2000 || this.dueAt - now > this.interval + 1000) this.next(); // 時刻を過ぎても動いていない・時計が変わった
  }

  // 1つの項目の描画に失敗しても、切り替えは続ける
  paint(item, node) { try { this.render(item, node); } catch (e) { console.warn('ticker', e); } }

  show(i, animate) {
    const item = this.items[i];
    this.index = i;
    const node = document.createElement('div');
    node.className = 'rot-item';
    this.paint(item, node);
    const old = this.cur;
    this.cur = node;
    if (!animate || !old || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      old?.remove();
      node.classList.add('rot-show');
      this.el.append(node);
    } else {
      // 次の項目は下（75%）から、表示中の項目は上（−75%）へ。同時に動かす
      node.classList.add('rot-enter');
      this.el.append(node);
      void node.offsetHeight; // 開始位置を確定させてから動かす
      node.classList.replace('rot-enter', 'rot-show');
      old.classList.replace('rot-show', 'rot-leave');
      setTimeout(() => old.remove(), this.duration + 50);
    }
    // 速く切り替えたときに、抜けていく途中の項目が残りすぎないように
    const leaving = this.el.querySelectorAll('.rot-leave');
    for (let k = 0; k < leaving.length - 1; k++) leaving[k].remove();
    this.schedule();
  }

  schedule(ms = this.interval) {
    clearTimeout(this.timer);
    this.timer = null;
    this.left = 0;
    if (!ms || this.items.length < 2 || this.holds.size || !this.interval) return;
    this.dueAt = Date.now() + ms;
    this.timer = setTimeout(() => { this.timer = null; this.next(); }, ms);
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.cur = null;
    this.el.replaceChildren();
  }

  destroy() {
    this.clear();
    document.removeEventListener('visibilitychange', this.onVis);
  }
}
