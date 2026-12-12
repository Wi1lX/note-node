// 全部测试：node tests/index.mjs（单进程，避免沙箱拦子进程）
import './node.test.mjs';
import './measure.test.mjs';
import './markdown.test.mjs';
import './components.test.mjs';
import './edit-bug.test.mjs';
import './app-flow.test.mjs';

const failed = globalThis.__testFailed || 0;
console.log(failed ? ('总失败项: ' + failed) : '全部测试通过');
process.exitCode = failed ? 1 : 0;
