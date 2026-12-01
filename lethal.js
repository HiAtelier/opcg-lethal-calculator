/*
 * リーサル計算ロジック（ブラウザ / Node 両対応）
 *
 * モデル（デッキタイプ非依存）:
 * - アタックはすべて相手リーダーへ。成功条件は 攻撃パワー >= 防御パワー
 * - 1回のアタックを止めるのに必要なカウンター値 r = 攻撃パワー - リーダーパワー + 1000（攻撃パワー < リーダーパワーなら止める必要なし）
 * - 相手のカウンターは手札1枚につき:
 *     ドン!!なし        … 最大 +2000
 *     0ドンの+3000イベント … +3000（相手が持ちうる枚数を入力で指定）
 *     アクティブドン!!1枚 … 最大 +4000（+3000 / +4000 のイベント）
 *   カウンターはアタックごとに出す（アタックをまたいで分割できない）
 * - ブロッカー1体につきアタック1回をタダで止められる（ブロックされない持ちは不可）
 * - ダメージ: 相手のライフが0のときにダメージが通れば勝ち。ライフがあるときは、ダメージの数（ダブルアタックは2）
 *   だけライフが減って手札に加わる（バニッシュならトラッシュ）。ただし残りライフより多くは減らない
 *   → 相手のライフが1枚のとき、ダブルアタックが通ってもライフが0になるだけで勝ちにはならない（公式Q&A）
 * - ライフで受けると、そのカードが手札に加わり「それより後のアタック」に使える（バニッシュなら加わらない）
 * - 相手はアタックの順番と各アタックのパワーを知っている前提で、最も手札を使わない守り方を選ぶ（攻撃側にとって最悪のケース）
 */
(function (root) {
  'use strict';

  const PLAIN = 2;  // ドン!!なしの最大カウンター（1000単位）
  const EVENT = 3;  // 0ドン+3000イベント
  const BOOST = 4;  // ドン!!1枚で出せる最大カウンター

  function requiredCounter(attackPower, leaderPower) {
    return attackPower >= leaderPower ? attackPower - leaderPower + 1000 : 0;
  }

  // r（1000単位）を止めるのに必要な最小枚数。ドン!!は d 枚まで、0ドン+3000イベントは e 枚まで使える
  const memo = new Map();
  function cardsNeeded(r, d, e) {
    if (r <= 0) return { cards: 0, don: 0, ev: 0 };
    const key = r * 10000 + d * 100 + e;
    if (memo.has(key)) return memo.get(key);
    let best = null;
    for (let k = 1; k <= r && !best; k++) {
      for (let ev = 0; ev <= Math.min(e, k) && !best; ev++) {
        for (let dn = 0; dn <= Math.min(d, k - ev); dn++) {
          if (PLAIN * (k - ev - dn) + EVENT * ev + BOOST * dn >= r) {
            best = { cards: k, don: dn, ev };
            break;
          }
        }
      }
    }
    memo.set(key, best);
    return best;
  }

  // 0ドン+3000イベントを「ちょうど e 枚」使い、ドン!!を d 枚まで使うときの最小枚数
  // k >= e + dn かつ 2k + e + 2dn >= r。e を固定すればドン!!1枚につき1枚ずつ節約できる（上限まで）
  function cardsExact(r, d, e) {
    if (r <= 0) return e === 0 ? { cards: 0, don: 0, ev: 0 } : null;
    if (e > 0 && EVENT * (e - 1) >= r) return null; // 使い切れないほどのイベントは無駄
    let best = null;
    for (let dn = 0; dn <= d; dn++) {
      const k = Math.max(e + dn, Math.ceil((r - e - 2 * dn) / 2), 1);
      if (!best || k < best.cards) best = { cards: k, don: dn, ev: e };
    }
    return best;
  }

  /** 決まった順番のアタックが全部通ったとき、相手が負けるか（ライフ0でダメージを受けるか） */
  function lethalIfAllTaken(seq, life) {
    let left = life;
    for (const a of seq) {
      if (a.passesFree) continue;
      if (left === 0) return true;
      left -= Math.min(a.damage, left);
    }
    return false;
  }

  /** 順番を選べるとき、全部通れば勝てるか（ダブルアタックをライフが多いうちに当てる順が最善） */
  function canBeLethal(attacks, life) {
    const seq = attacks.filter((a) => !a.passesFree).sort((x, y) => y.damage - x.damage);
    return lethalIfAllTaken(seq, life);
  }

  function buildAttacks(attackers, dons, opp) {
    return attackers.map((a, i) => {
      const power = a.power + 1000 * (dons[i] || 0);
      const req = requiredCounter(power, opp.leaderPower);
      return {
        index: i,
        name: a.name,
        leader: !!a.leader,
        don: dons[i] || 0,
        power,
        damage: a.double ? 2 : 1,
        unblockable: !!a.unblockable,
        banish: !!a.banish,
        reqValue: req,
        r: req / 1000,
        reqCardsPlain: cardsNeeded(req / 1000, 0, 0).cards, // 相手がドン!!を使えないときの必要枚数
        passesFree: req === 0,
      };
    });
  }

  /**
   * 決まった順番のアタック列に対する、相手の最善の守り方（深さ優先探索＋枝刈り）
   * @param seq        アタックの列（この順番でアタックする）
   * @param lifeUsable true ならライフで受けたカードを後のアタックのカウンターに使える
   * @param stopAt     必要手札がこの値以下の守り方が見つかった時点で打ち切る（順番の比較用）
   * @returns {hand, cards, don, ev, damageTaken, steps, cut}
   *   hand … 相手が最初に持っている必要がある手札の枚数（lifeUsable=false なら cards と同じ）
   *   cut  … 打ち切った場合 true（hand は stopAt 以下であることだけが保証される）
   *
   * 各アタックに対して「受ける／ブロック／カウンター（0ドンイベントを何枚使うか）」を分岐する。
   * ドン!!は使えば必ず1枚につき手札1枚を節約できる（上限まで）ので、早いアタックから使えるだけ使う
   * （早く節約するほど、その後の途中の手札に余裕が出るため、これが最善）。
   */
  function bestDefense(seq, opp, lifeUsable, stopAt) {
    const L = opp.life, B = opp.blockers || 0;
    const A = opp.activeDon || 0, E = opp.events || 0;
    const stop = typeof stopAt === 'number' ? stopAt : -1;
    const n = seq.length;
    let best = null, done = false;
    const path = new Array(n);

    function better(x) {
      if (!best) return true;
      const c = x.hand - best.hand || x.cards - best.cards || x.don - best.don || x.ev - best.ev;
      return c < 0;
    }

    function dfs(i, dmg, blk, donLeft, evLeft, cum, gained, hand, ev) {
      if (done) return;
      if (best && hand > best.hand) return; // これ以上良くならない
      if (i === n) {
        const res = { hand, cards: cum, don: A - donLeft, ev, damageTaken: dmg };
        if (better(res)) {
          res.steps = path.slice();
          best = res;
          if (hand <= stop) { best.cut = true; done = true; }
        }
        return;
      }
      const a = seq[i];
      if (a.passesFree) {
        path[i] = { attack: a, act: 'free', cards: 0, don: 0, ev: 0 };
        dfs(i + 1, dmg, blk, donLeft, evLeft, cum, gained, hand, ev);
        return;
      }
      if (dmg < L) {
        const tk = Math.min(a.damage, L - dmg); // 実際に減るライフ（残りライフまで）
        path[i] = { attack: a, act: 'take', taken: tk, cards: 0, don: 0, ev: 0 };
        dfs(i + 1, dmg + tk, blk, donLeft, evLeft, cum, gained + (a.banish ? 0 : tk), hand, ev);
      }
      if (blk < B && !a.unblockable) {
        path[i] = { attack: a, act: 'block', cards: 0, don: 0, ev: 0 };
        dfs(i + 1, dmg, blk + 1, donLeft, evLeft, cum, gained, hand, ev);
      }
      for (let e = 0; e <= evLeft; e++) {
        const floor = cardsExact(a.r, donLeft, e);
        if (!floor) break;
        const c = floor; // donLeft 枚まで使ったときの最小（必要以上のドン!!は使わない）
        const cum2 = cum + c.cards;
        const hand2 = Math.max(hand, cum2 - (lifeUsable ? gained : 0));
        path[i] = { attack: a, act: 'counter', cards: c.cards, don: c.don, ev: e };
        dfs(i + 1, dmg, blk, donLeft - c.don, evLeft - e, cum2, gained, hand2, ev + e);
      }
    }
    dfs(0, 0, 0, A, E, 0, 0, 0, 0);
    return best;
  }

  // 同じ性能のアタックの入れ替えを除いた全順列
  function distinctOrders(attacks) {
    const keyOf = (a) => `${a.power}|${a.damage}|${a.unblockable}|${a.banish}`;
    const out = [];
    const used = new Array(attacks.length).fill(false);
    const cur = [];
    const rec = () => {
      if (cur.length === attacks.length) { out.push(cur.slice()); return; }
      const seenKeys = new Set();
      for (let i = 0; i < attacks.length; i++) {
        if (used[i]) continue;
        const k = keyOf(attacks[i]);
        if (seenKeys.has(k)) continue;
        seenKeys.add(k);
        used[i] = true; cur.push(attacks[i]);
        rec();
        cur.pop(); used[i] = false;
      }
    };
    rec();
    return out;
  }

  /**
   * 1つの配分を評価する
   * @param opp {leaderPower, life, blockers, activeDon, events, hand(省略可)}
   * @param withOrders true なら順番ごとの評価も行う
   */
  function evaluate(attackers, dons, opp, withOrders) {
    const attacks = buildAttacks(attackers, dons, opp);
    const effective = attacks.filter((a) => !a.passesFree);
    const totalDamage = effective.reduce((s, a) => s + a.damage, 0);
    const lethalPotential = canBeLethal(attacks, opp.life);

    const noDon = bestDefense(attacks, Object.assign({}, opp, { activeDon: 0, events: 0 }), false);
    const withDon = bestDefense(attacks, opp, false);
    const out = {
      dons: dons.slice(),
      attacks,
      lethalPotential,
      totalDamage,
      cardsNoDon: noDon.cards,      // 相手がドン!!もイベントも使えないときの必要枚数
      cards: withDon.cards,         // 相手のアクティブドン!!・イベントを考慮した必要枚数（ライフで得たカードは使わない）
      value: withDon.steps.reduce((s, st) => s + (st.act === 'counter' ? st.attack.reqValue : 0), 0),
      defenseNoLife: withDon,
    };
    if (withOrders) attachOrders(out, opp);
    return out;
  }

  // 最善の順番（相手の必要手札が最大になる順番）を探す。ライフで得たカードも使える前提
  function attachOrders(out, opp) {
    let bestSeq = null, bestDef = null;
    for (const seq of distinctOrders(out.attacks)) {
      // すでに見つかった最善の値以下になると分かった時点で打ち切る
      const d = bestDefense(seq, opp, true, bestDef ? bestDef.hand : -1);
      if (!bestDef || d.hand > bestDef.hand) { bestSeq = seq; bestDef = d; }
    }
    const weakFirst = out.attacks.slice().sort((x, y) => x.power - y.power || x.index - y.index);
    out.bestOrder = { seq: bestSeq, hand: bestDef.hand, defense: bestDef };
    out.handBest = bestDef.hand;                                        // 最善の順番での必要手札
    out.handWeakFirst = bestDefense(weakFirst, opp, true).hand;         // 弱い順にアタックしたとき
    out.handStrongFirst = bestDefense(weakFirst.slice().reverse(), opp, true).hand; // 強い順
    if (typeof opp.hand === 'number' && opp.hand >= 0) {
      out.guaranteed = out.lethalPotential && out.handBest > opp.hand;
      out.needsLifeCards = out.lethalPotential && !out.guaranteed && out.cards > opp.hand;
    }
    return out;
  }

  /** 1つの配分について、全ての順番の必要手札を一覧にする（詳細表示用） */
  function orderTable(attacks, opp) {
    return distinctOrders(attacks)
      .map((seq) => ({ seq, defense: bestDefense(seq, opp, true) }))
      .sort((x, y) => y.defense.hand - x.defense.hand || y.defense.cards - x.defense.cards);
  }

  // ドン!!の配り方を全列挙（合計 total 枚をちょうど配る）
  function* distributions(n, total) {
    if (n === 0) { if (total === 0) yield []; return; }
    if (n === 1) { yield [total]; return; }
    for (let k = total; k >= 0; k--) {
      for (const rest of distributions(n - 1, total - k)) yield [k, ...rest];
    }
  }

  // 出来上がるアタック（パワーと効果）の組み合わせが同じ配り方は、計算上まったく同じなので1つにまとめる
  // 例: リーダー5000に+2・キャラ5000に+1 と、リーダーに+1・キャラに+2 は、どちらも 7000/6000
  function signature(attackers, dons) {
    return attackers
      .map((a, i) => `${a.power + 1000 * dons[i]}|${a.double ? 1 : 0}|${a.unblockable ? 1 : 0}|${a.banish ? 1 : 0}`)
      .sort()
      .join(',');
  }

  const SORTS = {
    order: (a, b) => b.handBest - a.handBest || b.cards - a.cards || b.cardsNoDon - a.cardsNoDon || b.value - a.value,
    cards: (a, b) => b.cards - a.cards || b.handBest - a.handBest || b.cardsNoDon - a.cardsNoDon || b.value - a.value,
    nodon: (a, b) => b.cardsNoDon - a.cardsNoDon || b.cards - a.cards || b.handBest - a.handBest || b.value - a.value,
  };

  /** 全パターンを評価して並べる */
  function solve(attackers, donCount, opp, sortKey) {
    const seen = new Set();
    const results = [];
    for (const dons of distributions(attackers.length, donCount)) {
      const sig = signature(attackers, dons);
      if (seen.has(sig)) continue;
      seen.add(sig);
      results.push(evaluate(attackers, dons, opp, true));
    }
    const cmp = SORTS[sortKey] || SORTS.order;
    results.sort((a, b) => (b.lethalPotential - a.lethalPotential) || cmp(a, b));
    return results;
  }

  /* ===================== パターン指定モード ===================== */

  /**
   * 決まった順番のアタック列に対する守り方の選択肢を全部たどり、
   * (必要手札, 合計カウンター値) がパレート最適なものだけを返す
   * 合計カウンター値 = 止めたアタックの必要カウンター値の合計
   */
  function defenseOptions(seq, opp, lifeUsable) {
    const L = opp.life, B = opp.blockers || 0;
    const A = opp.activeDon || 0;
    const n = seq.length;
    const all = [];
    const path = new Array(n);
    function dfs(i, dmg, blk, donLeft, evLeft, cum, gained, hand, value) {
      if (i === n) {
        all.push({ hand, cards: cum, value, don: A - donLeft, damageTaken: dmg, steps: path.slice() });
        return;
      }
      const a = seq[i];
      if (a.passesFree) {
        path[i] = { attack: a, act: 'free', cards: 0, don: 0, ev: 0 };
        return dfs(i + 1, dmg, blk, donLeft, evLeft, cum, gained, hand, value);
      }
      if (dmg < L) {
        const tk = Math.min(a.damage, L - dmg);
        path[i] = { attack: a, act: 'take', taken: tk, cards: 0, don: 0, ev: 0 };
        dfs(i + 1, dmg + tk, blk, donLeft, evLeft, cum, gained + (a.banish ? 0 : tk), hand, value);
      }
      if (blk < B && !a.unblockable) {
        path[i] = { attack: a, act: 'block', cards: 0, don: 0, ev: 0 };
        dfs(i + 1, dmg, blk + 1, donLeft, evLeft, cum, gained, hand, value);
      }
      for (let e = 0; e <= evLeft; e++) {
        const c = cardsExact(a.r, donLeft, e);
        if (!c) break;
        const cum2 = cum + c.cards;
        path[i] = { attack: a, act: 'counter', cards: c.cards, don: c.don, ev: e };
        dfs(i + 1, dmg, blk, donLeft - c.don, evLeft - e, cum2, gained,
          Math.max(hand, cum2 - (lifeUsable ? gained : 0)), value + a.reqValue);
      }
    }
    dfs(0, 0, 0, A, opp.events || 0, 0, 0, 0, 0);
    // パレート集合（手札・カウンター値の両方で劣るものを除く）。同じ値の組は1つに
    all.sort((x, y) => x.hand - y.hand || x.value - y.value || x.cards - y.cards || x.don - y.don);
    const front = [];
    let minValue = Infinity;
    for (const o of all) {
      if (o.value < minValue) { front.push(o); minValue = o.value; }
    }
    return front;
  }

  /** 指定した配り方・順番の評価。order はアタッカーの添字の並び */
  function evaluatePattern(attackers, dons, order, opp) {
    const attacks = buildAttacks(attackers, dons, opp);
    const seq = order.map((i) => attacks[i]);
    const totalDamage = attacks.filter((a) => !a.passesFree).reduce((s, a) => s + a.damage, 0);
    return {
      attacks,
      seq,
      lethalPotential: lethalIfAllTaken(seq, opp.life),
      totalDamage,
      noLife: bestDefense(seq, opp, false),
      withLife: bestDefense(seq, opp, true),
      noDon: bestDefense(seq, Object.assign({}, opp, { activeDon: 0, events: 0 }), false),
      options: defenseOptions(seq, opp, true),
    };
  }

  /* ===================== 手札未知モード ===================== */

  // カードの種類: 0=カウンターなし, 1=+1000, 2=+2000, 3=0ドン+3000イベント, 4=1ドンのカウンターイベント(+4000まで)
  const TYPE_VALUE = [0, 1, 2, 3, 4];
  const TYPE_KEYS = ['c0', 'c1', 'c2', 'e3', 'e4'];

  function makeRng(seed) {
    let a = seed >>> 0;
    return function () { // mulberry32
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * 山（デッキ構成 − 分かっている手札）から、未知の手札とライフを非復元抽出したサンプルを作る
   * @param deck  {size, c1, c2, e3, e4}（c0 は残り）
   * @param known [c0, c1, c2, e3, e4] 分かっている手札の枚数
   * @returns [{hand: [5種の枚数], lifeSeq: [上から順の種類]}]
   */
  function drawSamples(deck, known, handCount, life, n, seed) {
    known = known || [0, 0, 0, 0, 0];
    const size = deck.size || 50;
    const counts = [0, deck.c1 || 0, deck.c2 || 0, deck.e3 || 0, deck.e4 || 0];
    counts[0] = size - counts[1] - counts[2] - counts[3] - counts[4];
    if (counts[0] < 0) throw new Error('デッキ構成の合計がデッキ枚数を超えています');
    const knownTotal = known.reduce((s, x) => s + x, 0);
    if (knownTotal > handCount) throw new Error('分かっている手札が手札の枚数を超えています');
    const pool = [];
    for (let t = 0; t < 5; t++) for (let k = 0; k < Math.max(0, counts[t] - known[t]); k++) pool.push(t);
    const unknown = handCount - knownTotal;
    if (unknown + life > pool.length) throw new Error('山の枚数が足りません');
    const rng = makeRng(seed);
    const out = [];
    for (let s = 0; s < n; s++) {
      const p = pool.slice();
      const take = unknown + life;
      for (let k = 0; k < take; k++) { // 部分的なフィッシャー–イェーツ
        const j = k + Math.floor(rng() * (p.length - k));
        const tmp = p[k]; p[k] = p[j]; p[j] = tmp;
      }
      const hand = known.slice();
      for (let k = 0; k < unknown; k++) hand[p[k]]++;
      out.push({ hand, lifeSeq: p.slice(unknown, unknown + life) });
    }
    return out;
  }

  // r 以上を無駄なく出せるカードの組み合わせ [n1, n2, n3, n4]（どれか1枚抜くと足りない）
  function counterCombos(r, h, donLeft) {
    const out = [];
    const m4 = Math.min(h[4], donLeft, Math.ceil(r / 4));
    for (let n4 = 0; n4 <= m4; n4++) {
      const m3 = Math.min(h[3], Math.ceil(r / 3));
      for (let n3 = 0; n3 <= m3; n3++) {
        const m2 = Math.min(h[2], Math.ceil(r / 2));
        for (let n2 = 0; n2 <= m2; n2++) {
          const rest = r - 4 * n4 - 3 * n3 - 2 * n2;
          const n1 = Math.max(0, rest);
          if (n1 > h[1]) continue;
          const sum = 4 * n4 + 3 * n3 + 2 * n2 + n1;
          if (sum < r) continue;
          if ((n4 && sum - 4 >= r) || (n3 && sum - 3 >= r) || (n2 && sum - 2 >= r) || (n1 && sum - 1 >= r)) continue;
          out.push([n1, n2, n3, n4]);
        }
      }
    }
    return out;
  }

  /** 決まった手札・ライフの中身で、相手が守り切れるか（相手は中身もこちらの順番も知っている前提） */
  function canSurvive(seq, opp, hand, lifeSeq) {
    const L = opp.life, B = opp.blockers || 0;
    const n = seq.length;
    const memo = new Map();
    function dfs(i, dmg, blk, don, h, lp) {
      if (i === n) return true;
      const key = i + '|' + dmg + '|' + blk + '|' + don + '|' + h.join(',') + '|' + lp;
      const hit = memo.get(key);
      if (hit !== undefined) return hit;
      const a = seq[i];
      let ok = false;
      if (a.passesFree) ok = dfs(i + 1, dmg, blk, don, h, lp);
      if (!ok && dmg < L) {
        const tk = Math.min(a.damage, L - dmg);
        let h2 = h;
        if (!a.banish) {
          h2 = h.slice();
          for (let k = 0; k < tk && lp + k < lifeSeq.length; k++) h2[lifeSeq[lp + k]]++;
        }
        ok = dfs(i + 1, dmg + tk, blk, don, h2, lp + tk);
      }
      if (!ok && blk < B && !a.unblockable) ok = dfs(i + 1, dmg, blk + 1, don, h, lp);
      if (!ok) {
        for (const [n1, n2, n3, n4] of counterCombos(a.r, h, don)) {
          const h2 = h.slice();
          h2[1] -= n1; h2[2] -= n2; h2[3] -= n3; h2[4] -= n4;
          if (dfs(i + 1, dmg, blk, don - n4, h2, lp)) { ok = true; break; }
        }
      }
      memo.set(key, ok);
      return ok;
    }
    return dfs(0, 0, 0, opp.activeDon || 0, hand.slice(), 0);
  }

  /** サンプル集合に対するリーサル成功率（相手が守り切れないサンプルの割合）と95%信頼区間の幅 */
  function successRate(seq, opp, samples) {
    if (!lethalIfAllTaken(seq, opp.life)) {
      return { rate: 0, ci: 0, n: samples.length };
    }
    let fail = 0;
    for (const s of samples) if (!canSurvive(seq, opp, s.hand, s.lifeSeq)) fail++;
    const p = fail / samples.length;
    return { rate: p, ci: 1.96 * Math.sqrt(p * (1 - p) / samples.length), n: samples.length };
  }

  /**
   * 手札未知モードの全体評価（ジェネレーター。進捗を yield し、最後に結果を return する）
   * @param deck  デッキ構成 {size, c1, c2, e3, e4}
   * @param known 分かっている手札 [c0, c1, c2, e3, e4]
   * @param opts  {seed, n1, n2, top, maxOrders, extraOrders}
   */
  function* solveUnknown(attackers, donCount, opp, deck, known, opts) {
    opts = Object.assign({ seed: 20261125, n1: 200, n2: 2000, top: 20, screen: 3, maxOrders: 120, extraOrders: 30 }, opts);
    known = known || [0, 0, 0, 0, 0];
    // 最悪ケース（参考値）。0ドン+3000イベントはデッキ構成の枚数を上限にする
    const worstOpp = Object.assign({}, opp, { events: Math.min(opp.hand, (deck.e3 || 0)) });
    const results = solve(attackers, donCount, worstOpp, 'order');
    const samples1 = drawSamples(deck, known, opp.hand, opp.life, opts.n1, opts.seed);
    const samples2 = drawSamples(deck, known, opp.hand, opp.life, opts.n2, opts.seed + 1);
    const lethal = results.filter((r) => r.lethalPotential);
    const sortWeak = (attacks) => attacks.slice().sort((x, y) => x.power - y.power || x.index - y.index);
    const seqKey = (seq) => seq.map((a) => a.index).join(',');

    // 第1段階: 全配り方 × 3つの順番 × 少数サンプル
    let k = 0;
    for (const r of lethal) {
      const weak = sortWeak(r.attacks);
      const cands = [r.bestOrder.seq, weak, weak.slice().reverse()];
      let best = null;
      for (const seq of cands) {
        const s = successRate(seq, opp, samples1);
        if (!best || s.rate > best.rate) best = Object.assign({ seq }, s);
      }
      r.unknown = { rate: best.rate, ci: best.ci, n: best.n, bestSeq: best.seq, stage: 1 };
      if (++k % 5 === 0) yield { phase: 1, done: k, total: lethal.length };
    }
    for (const r of results) if (!r.lethalPotential) r.unknown = { rate: 0, ci: 0, n: 0, bestSeq: r.attacks, stage: 0 };

    // 第2段階: 上位の配り方について、順番を少数サンプルでふるいにかけ、上位の順番を多数サンプルで確定
    lethal.sort((a, b) => b.unknown.rate - a.unknown.rate || b.handBest - a.handBest);
    const top = lethal.slice(0, opts.top);
    const rng = makeRng(opts.seed + 7);
    k = 0;
    for (const r of top) {
      const weak = sortWeak(r.attacks);
      const strong = weak.slice().reverse();
      let orders = distinctOrders(r.attacks);
      if (orders.length > opts.maxOrders) {
        for (let i = orders.length - 1; i > 0; i--) { // シャッフルして一部だけ使う
          const j = Math.floor(rng() * (i + 1));
          const t = orders[i]; orders[i] = orders[j]; orders[j] = t;
        }
        orders = [r.bestOrder.seq, weak, strong].concat(orders.slice(0, opts.extraOrders));
      }
      const screened = orders
        .map((seq) => ({ seq, rate: successRate(seq, opp, samples1).rate }))
        .sort((x, y) => y.rate - x.rate);
      const finalists = [];
      const seen = new Set();
      for (const o of screened) {
        if (finalists.length >= opts.screen) break;
        if (seen.has(seqKey(o.seq))) continue;
        seen.add(seqKey(o.seq)); finalists.push(o.seq);
      }
      let best = null;
      for (const seq of finalists) {
        const s = successRate(seq, opp, samples2);
        if (!best || s.rate > best.rate) best = Object.assign({ seq }, s);
      }
      r.unknown = {
        rate: best.rate, ci: best.ci, n: best.n, bestSeq: best.seq, stage: 2,
        rateWeakFirst: successRate(weak, opp, samples2).rate,
        rateStrongFirst: successRate(strong, opp, samples2).rate,
        orderRates: screened.slice(0, 10),
      };
      yield { phase: 2, done: ++k, total: top.length };
    }

    // 多数サンプルで確定した配り方（第2段階）を先に並べる。第1段階の成功率は少数サンプルの粗い値なので、
    // 第2段階の値と混ぜて比べると、たまたま高く出た配り方が最善になってしまう
    results.sort((a, b) => b.unknown.stage - a.unknown.stage || b.unknown.rate - a.unknown.rate || b.handBest - a.handBest);
    return results;
  }

  const api = {
    lethalIfAllTaken, canBeLethal,
    requiredCounter, cardsNeeded, cardsExact, evaluate, bestDefense, distinctOrders, orderTable, solve, distributions,
    defenseOptions, evaluatePattern,
    makeRng, drawSamples, counterCombos, canSurvive, successRate, solveUnknown, TYPE_KEYS, TYPE_VALUE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Lethal = api;
})(this);
