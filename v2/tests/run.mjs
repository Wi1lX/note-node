// 极简测试器：单进程、零依赖、按注册顺序输出
const cases = [];
export function test(name, fn) { cases.push({ name, fn }); }

export async function runAll(label) {
  console.log('== ' + label + ' ==');
  let pass = 0, fail = 0;
  for (const c of cases.splice(0)) {
    try { await c.fn(); pass++; console.log('  PASS ' + c.name); }
    catch (e) { fail++; console.log('  FAIL ' + c.name + '  → ' + (e && e.message ? e.message : e)); }
  }
  console.log('  → ' + label + ': ' + pass + ' 通过, ' + fail + ' 失败');
  console.log('');
  if (fail) globalThis.__testFailed = (globalThis.__testFailed || 0) + fail;
  return { pass, fail };
}

export function eq(a, b, msg) {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error((msg || 'not equal') + '  got=' + A + ' want=' + B);
}
export function ok(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
