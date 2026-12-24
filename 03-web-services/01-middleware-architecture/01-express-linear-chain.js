/**
 * 实验 01：手写迷你 Express 线性调用链（零第三方依赖）
 *
 * 运行：node 03-web-services/01-middleware-architecture/01-express-linear-chain.js
 *
 * 演示内容：
 * 1. 普通中间件 (req, res, next) 按注册顺序线性执行
 * 2. 为什么在 next() 后面直接算异步耗时不准，必须用 res.on('finish')
 * 3. 短路拦截（鉴权不通过直接返回 401，不再调用 next()）
 * 4. 错误冒泡：next(err) 与同步 throw 都会跳过普通中间件，直达 4 参数错误处理中间件
 */

const http = require('node:http');

function createMiniExpress() {
  // 存储所有中间件函数的数组，按 app.use 的顺序线性排列
  const stack = [];

  function app(req, res) {
    let idx = 0;

    // 统一的“往下走一步”调度器
    function next(err) {
      if (idx >= stack.length) {
        // 如果所有中间件都走完了还没响应，如果有错误就兜底 500，否则 404
        if (!res.writableEnded) {
          res.statusCode = err ? 500 : 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err ? err.message : `未找到路由: ${req.url}`,
            })
          );
        }
        return;
      }

      const layer = stack[idx++];
      // 踩坑重点！Express 就是靠函数的形参个数 fn.length === 4 来判断它是不是错误中间件
      const isErrorHandler = layer.length === 4;

      try {
        if (err) {
          // 带着错误往下找：跳过所有普通中间件，只执行 4 参数错误处理中间件
          if (isErrorHandler) {
            layer(err, req, res, next);
          } else {
            next(err);
          }
        } else {
          // 正常请求：跳过 4 参数错误处理中间件，只执行普通中间件
          if (!isErrorHandler) {
            layer(req, res, next);
          } else {
            next();
          }
        }
      } catch (syncError) {
        // 同步 throw 出来的异常，自动转成 next(err) 继续往后找错误中间件
        next(syncError);
      }
    }

    next();
  }

  app.use = function use(fn) {
    stack.push(fn);
    return app;
  };

  return app;
}

const app = createMiniExpress();

// 中间件 1：日志 & 计时对比（演示 Express 线性调用链的核心特点）
app.use((req, res, next) => {
  const start = Date.now();
  console.log(`\n[M1-日志] 收到请求 ${req.method} ${req.url}`);

  // 正确姿势：监听响应真正结束的 'finish' 事件，才能拿到异步路由的真实耗时
  res.on('finish', () => {
    console.log(
      `[M1-日志] (正确: res.on('finish')) 状态码=${res.statusCode}, 真实耗时=${Date.now() - start}ms`
    );
  });

  next();

  // 踩坑示范：next() 是同步返回的，不会等待下游 setTimeout 之类的异步操作！
  // 所以这一行拿到的耗时永远接近 0ms，新手很容易在这里被骗。
  console.log(
    `[M1-日志] (踩坑: next() 之后立刻算) 表观耗时=${Date.now() - start}ms`
  );
});

// 中间件 2：简易鉴权（演示短路拦截）
app.use((req, res, next) => {
  const token = req.headers['x-token'];
  console.log(`[M2-鉴权] 检查 token=${token || '(无)'}`);

  if (req.url === '/secret' && token !== 'ok-123') {
    console.log('[M2-鉴权] 未授权！直接返回 401，不再调用 next()（短路）');
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ message: '请先登录' }));
    return;
  }

  next();
});

// 中间件 3：模拟异步业务路由
app.use((req, res, next) => {
  if (req.url === '/hello') {
    console.log('[M3-业务] 开始模拟 60ms 异步查数据库...');
    setTimeout(() => {
      console.log('[M3-业务] 异步查询完成，发送响应');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ message: '你好，这是异步响应' }));
    }, 60);
    return;
  }

  if (req.url === '/boom-async') {
    console.log('[M3-业务] 模拟异步操作出错，调用 next(err)');
    setTimeout(() => {
      next(new Error('数据库连接突然断开'));
    }, 20);
    return;
  }

  if (req.url === '/boom-sync') {
    console.log('[M3-业务] 模拟同步抛错 throw new Error(...)');
    throw new Error('JSON 解析崩溃');
  }

  next();
});

// 中间件 4：放在错误发生后面的普通中间件（出错时会被跳过！）
app.use((req, res, next) => {
  console.log('[M4-后续普通中间件] 正常未命中路由时才会走到我这里');
  next();
});

// 中间件 5：错误处理中间件（必须写满 4 个参数：err, req, res, next！）
// 踩坑提醒：就算函数体里没用到 next，也不能删掉，否则 fn.length 变成 3 就不会被当成错误中间件了！
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.log(`[M5-错误兜底] 捕获到错误: "${err.message}"（跳过了 M4）`);
  res.statusCode = 500;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error: err.message }));
});

// 辅助函数：发送一次本地 HTTP 请求并读取响应
function request(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path, method: 'GET', headers },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({ statusCode: res.statusCode, body });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

// 启动本地临时服务 -> 自动发测试请求 -> 关闭服务，确保脚本可独立运行且退出码为 0
async function main() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  console.log(`=== 迷你 Express 实验服务启动在 http://127.0.0.1:${port} ===`);

  try {
    const r1 = await request(port, '/hello');
    console.log('>> 响应 1:', r1.statusCode, r1.body);

    const r2 = await request(port, '/secret');
    console.log('>> 响应 2:', r2.statusCode, r2.body);

    const r3 = await request(port, '/boom-async');
    console.log('>> 响应 3:', r3.statusCode, r3.body);

    const r4 = await request(port, '/boom-sync');
    console.log('>> 响应 4:', r4.statusCode, r4.body);
  } finally {
    // 一定要关闭 server，不然事件循环不会退出
    await new Promise((resolve) => server.close(resolve));
    console.log('\n=== 服务已安全关闭，实验结束 ===');
  }
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exit(1);
});
