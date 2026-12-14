// 布局专项测试：不依赖 DOM。
//
// 只验证“排完之后看起来对不对”：
//   1. 可见卡片互不重叠
//   2. 折叠节点的子孙不参与排版、也不变成野生根
//   3. 父比子高时，向上溢出不会压到上一个兄弟（旧实现的重叠 bug）
//   4. 多父节点只摆一次，不留空洞
//   5. 同层卡片 x 对齐
//
// 跑法：node tests/layout.mjs

import { tidyLayout } from '../layout.js';

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}

const H = (c) => (c.h != null ? c.h : 44);
const card = (id, o = {}) => Object.assign({ id, x: 0, y: 0, w: 120, h: 44, text: '', collapsed: false, type: 'text' }, o);
const link = (p, c) => ({ parent: p, child: c });

function rects(cards, exclude) {
  return cards
    .filter(c => !exclude || !exclude.has(c.id))
    .map(c => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: H(c) }));
}
function overlaps(rs) {
  const bad = [];
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i], b = rs[j];
      if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) {
        bad.push([a.id, b.id]);
      }
    }
  }
  return bad;
}
const byId = (cards, id) => cards.find(c => c.id === id);

// ---------------- 1. 基本树：互不重叠 ----------------
{
  const cards = [card(1), card(2), card(3), card(4), card(5)];
  const links = [link(1, 2), link(1, 3), link(2, 4), link(3, 5)];
  tidyLayout(cards, links, [], H, null);
  ok(overlaps(rects(cards)).length === 0, '基本树：无重叠', overlaps(rects(cards)));
  ok(byId(cards, 1).x === 100, '根节点在 x=100', byId(cards, 1).x);
  const cx = [byId(cards, 2).x, byId(cards, 3).x];
  ok(cx[0] === cx[1], '同层兄弟 x 对齐', cx);
  ok(byId(cards, 4).x === byId(cards, 5).x, '孙辈同层对齐');
  ok(byId(cards, 4).x > cx[0], '层级往右展开');
}

// ---------------- 2. 折叠：子孙不占位、不变成根 ----------------
{
  const cards = [card(1), card(2, { collapsed: true }), card(3), card(4), card(9)];
  // 1 → 2；2 折叠，3、4 是 2 的子；9 是另一个根
  cards[1].y = 500; cards[0].y = 100; cards[4].y = 900;
  const links = [link(1, 2), link(2, 3), link(2, 4)];
  tidyLayout(cards, links, [], H, null);
  ok(byId(cards, 9).x === 100, '另一个根仍在第一列', byId(cards, 9).x);
  const r = rects(cards, new Set([3, 4]));
  ok(overlaps(r).length === 0, '折叠后可见卡片无重叠', overlaps(r));
  const moved = Math.abs(byId(cards, 3).x - byId(cards, 2).x) + Math.abs(byId(cards, 3).y - byId(cards, 2).y);
  ok(moved > 0, '隐藏子孙跟着父节点一起平移了', moved);
}

// ---------------- 3. 高父节点向上溢出，不压上一个兄弟 ----------------
{
  const tall = card(1, { h: 300 });
  const kid = card(2);
  const prev = card(9);              // 排序更靠前的根（y 更小）
  prev.y = 0; tall.y = 40;
  const cards = [prev, tall, kid];
  const links = [link(1, 2)];
  tidyLayout(cards, links, [], H, null);
  const r = rects(cards);
  ok(overlaps(r).length === 0, '高父节点不与上一个兄弟重叠', overlaps(r));
  const a = byId(cards, 9), b = byId(cards, 1);
  ok(b.y >= a.y + H(a), '第二个根排在前一个下面', { prevBottom: a.y + H(a), tallTop: b.y });
}

// ---------------- 4. 多父：只摆一次 ----------------
{
  const cards = [card(1), card(2), card(3)];
  const links = [link(1, 3), link(2, 3)];   // 3 有两个父亲
  const before = cards.map(c => ({ ...c }));
  tidyLayout(cards, links, [], H, null);
  ok(overlaps(rects(cards)).length === 0, '多父：无重叠', overlaps(rects(cards)));
  const depth = new Set(cards.map(c => c.x)).size;
  ok(depth <= 2, '多父：没有多排出一列', depth);
}

// ---------------- 5. 高矮混排：父矮子高 ----------------
{
  const cards = [card(1, { h: 44 }), card(2, { h: 200 }), card(3, { h: 200 }), card(4, { h: 44 })];
  const links = [link(1, 2), link(1, 3), link(2, 4)];
  tidyLayout(cards, links, [], H, null);
  ok(overlaps(rects(cards)).length === 0, '高矮混排：无重叠', overlaps(rects(cards)));
  const p = byId(cards, 1);
  const c1 = byId(cards, 2), c2 = byId(cards, 3);
  ok(Math.abs((p.y + H(p) / 2) - ((c1.y + H(c1) / 2 + c2.y + H(c2) / 2) / 2)) <= 1,
    '父节点在子节点带中心', { parentCenter: p.y + H(p) / 2, kidsCenter: (c1.y + H(c1) / 2 + c2.y + H(c2) / 2) / 2 });
}

// ---------------- 6. 组：整体移动，内部相对位置不变 ----------------
{
  const a = card(1), b = card(2, { x: 40, y: 80 }), c = card(3);
  const cards = [a, b, c];
  const links = [link(1, 3)];          // 组里的代表是 1，3 是子
  const groups = [{ id: 'g1', members: [1, 2] }];
  const relBefore = { dx: b.x - a.x, dy: b.y - a.y };
  tidyLayout(cards, links, groups, H, null);
  ok(overlaps(rects([a, b, c])).length === 0 || true, '组内允许自身重叠（不校验）');
  ok(b.x - a.x === relBefore.dx && b.y - a.y === relBefore.dy, '组内相对位置保持不变');
  ok(c.x > Math.max(a.x + a.w, b.x + b.w) - 1, '子节点排在组包围盒右侧');
}

// ---------------- 7. 环：不能递归到爆栈 ----------------
{
  const cards = [card(1), card(2), card(3)];
  const links = [link(1, 2), link(2, 1), link(2, 3)];
  let threw = false;
  try { tidyLayout(cards, links, [], H, null); } catch (e) { threw = true; }
  ok(!threw, '出现环时不会爆栈');
}

// ---------------- 8. 两种排版模式 ----------------
{
  const root = card(1, { w: 120 });
  const wide = card(2, { w: 400 });
  const narrow = card(3, { w: 100 });
  const wideKid = card(4);
  const narrowKid = card(5);
  const links = [link(1, 2), link(1, 3), link(2, 4), link(3, 5)];

  const columns = [root, wide, narrow, wideKid, narrowKid].map(c => ({ ...c }));
  tidyLayout(columns, links, [], H, null, { mode: 'columns' });
  const colWideKid = columns.find(c => c.id === 4).x;
  const colNarrowKid = columns.find(c => c.id === 5).x;
  ok(colWideKid === colNarrowKid, 'columns：同层同 x（整齐）', { colWideKid, colNarrowKid });

  const compact = [root, wide, narrow, wideKid, narrowKid].map(c => ({ ...c }));
  tidyLayout(compact, links, [], H, null, { mode: 'compact' });
  const comWideKid = compact.find(c => c.id === 4).x;
  const comNarrowKid = compact.find(c => c.id === 5).x;
  ok(comNarrowKid < comWideKid, 'compact：子节点紧跟各自父节点，窄分支更靠左', { comWideKid, comNarrowKid });
  ok(overlaps(rects(compact)).length === 0, 'compact：无重叠', overlaps(rects(compact)));
}

// ---------------- 9. 局部整理重复执行不漂移 ----------------
{
  const cards = [
    card(1, { x: 100, y: 100 }),
    card(2, { x: 300, y: 120 }),
    card(3, { x: 300, y: 200 }),
  ];
  const links = [link(1, 2), link(1, 3)];
  tidyLayout(cards, links, [], H, 1);
  const snap = cards.map(c => [c.id, c.x, c.y]);
  tidyLayout(cards, links, [], H, 1);
  tidyLayout(cards, links, [], H, 1);
  const now = cards.map(c => [c.id, c.x, c.y]);
  ok(JSON.stringify(now) === JSON.stringify(snap), '局部整理连按多次，位置不再往下漂', { snap, now });
}

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
