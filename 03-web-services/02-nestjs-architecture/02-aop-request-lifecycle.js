/**
 * 实验 02：模拟 NestJS 的 AOP 请求生命周期（零第三方依赖）
 *
 * 运行：node 03-web-services/02-nestjs-architecture/02-aop-request-lifecycle.js
 *
 * 演示 NestJS 把“万能中间件”拆分成专人专岗的切面执行顺序：
 *   Middleware → Guard → Interceptor(before) → Pipe → Controller/Service
 *              → Interceptor(after) → Exception Filter（出错时兜底）
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 统一的业务异常基类（类似 NestJS 的 HttpException）
class HttpException extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ==================== 1. Middleware（通用 HTTP 层） ====================
async function loggerMiddleware(ctx, next) {
  ctx.trace.push(`1.Middleware(进入 ${ctx.req.method} ${ctx.req.path})`);
  await next();
  ctx.trace.push('7.Middleware(离开)');
}

// ==================== 2. Guard（守卫：管权限） ====================
function authGuard(ctx) {
  const token = ctx.req.headers['x-token'];
  const allowed = token === 'vip-token';
  ctx.trace.push(`2.Guard(鉴权=${allowed ? '放行' : '拒绝'})`);
  return allowed;
}

// ==================== 3. Interceptor（拦截器：洋葱式包裹 Controller） ====================
async function responseWrapInterceptor(ctx, handler) {
  const start = Date.now();
  ctx.trace.push('3.Interceptor-Before(开始计时)');

  const rawResult = await handler();

  const costMs = Date.now() - start;
  ctx.trace.push(`6.Interceptor-After(包装响应, 耗时=${costMs}ms)`);
  return {
    success: true,
    costMs,
    data: rawResult,
  };
}

// ==================== 4. Pipe（管道：参数转换与校验） ====================
function parseIntPipe(rawValue, fieldName) {
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num <= 0) {
    throw new HttpException(400, `参数 ${fieldName}="${rawValue}" 不是有效的正整数`);
  }
  return num;
}

// ==================== 5. Controller + Service（只写纯粹的业务逻辑） ====================
class OrderService {
  constructor() {
    this.orders = new Map([
      [42, { id: 42, title: 'NestJS 实战小册', price: 68 }],
    ]);
  }

  async findOrderById(id) {
    // 模拟异步查库
    await sleep(25);
    const order = this.orders.get(id);
    if (!order) {
      throw new HttpException(404, `找不到编号为 ${id} 的订单`);
    }
    return order;
  }
}

class OrderController {
  constructor(orderService) {
    this.orderService = orderService;
  }

  async getOrder(id) {
    // 进到这里时，鉴权已经在 Guard 通过、id 已经被 Pipe 转成了正整数！
    return this.orderService.findOrderById(id);
  }
}

// ==================== 6. Exception Filter（异常过滤器：统一格式化错误） ====================
function httpExceptionFilter(err, ctx) {
  const status = err instanceof HttpException ? err.status : 500;
  ctx.trace.push(`ExceptionFilter(捕获 ${status}: ${err.message})`);
  return {
    status,
    body: {
      success: false,
      statusCode: status,
      message: err.message,
      path: ctx.req.path,
    },
  };
}

// ==================== 生命周期调度器（简化版 NestJS 内核） ====================
function createPipeline({ middleware, guard, interceptor, pipe, controller }) {
  return async function handleRequest(req) {
    const ctx = { req, trace: [] };
    let response = { status: 200, body: null };

    try {
      await middleware(ctx, async () => {
        // 第 2 步：Guard 拦截无权限请求，Controller 根本不会被调用
        if (!guard(ctx)) {
          throw new HttpException(403, '无权限访问该接口');
        }

        // 第 3 & 6 步：Interceptor 包裹 Pipe + Controller 执行
        const wrappedBody = await interceptor(ctx, async () => {
          // 第 4 步：Pipe 把 URL 字符串 "42" 转换成数字 42，非法输入直接抛 400
          const orderId = pipe(req.params.id, 'id');
          ctx.trace.push(
            `4.Pipe(参数转换 "${req.params.id}" -> ${orderId} [${typeof orderId}])`
          );

          // 第 5 步：执行真正的业务控制器
          ctx.trace.push('5.Controller(执行业务逻辑)');
          return controller.getOrder(orderId);
        });

        response = { status: 200, body: wrappedBody };
      });
    } catch (err) {
      // 任何一层抛出的错误都统一交给 Exception Filter 格式化
      response = httpExceptionFilter(err, ctx);
    }

    return { response, trace: ctx.trace };
  };
}

async function runCase(title, handleRequest, req) {
  console.log(`\n=== ${title} ===`);
  const { response, trace } = await handleRequest(req);
  console.log('执行轨迹:\n  ' + trace.join('\n  '));
  console.log('返回结果:', response.status, JSON.stringify(response.body));
}

async function main() {
  const orderService = new OrderService();
  const orderController = new OrderController(orderService);

  const handleRequest = createPipeline({
    middleware: loggerMiddleware,
    guard: authGuard,
    interceptor: responseWrapInterceptor,
    pipe: parseIntPipe,
    controller: orderController,
  });

  // 场景 1：正常请求（字符串 "42" 被 Pipe 转成数字 42，并被 Interceptor 统一包装）
  await runCase('场景 1：正常已授权请求', handleRequest, {
    method: 'GET',
    path: '/orders/42',
    headers: { 'x-token': 'vip-token' },
    params: { id: '42' },
  });

  // 场景 2：未授权请求（Guard 直接拦截，Pipe / Interceptor / Controller 都不执行）
  await runCase('场景 2：无权限请求（Guard 拦截）', handleRequest, {
    method: 'GET',
    path: '/orders/42',
    headers: {},
    params: { id: '42' },
  });

  // 场景 3：非法参数（Pipe 校验失败抛 400，Controller 不执行）
  await runCase('场景 3：非法参数（Pipe 拦截）', handleRequest, {
    method: 'GET',
    path: '/orders/abc',
    headers: { 'x-token': 'vip-token' },
    params: { id: 'abc' },
  });

  // 场景 4：业务异常（Service 找不到订单抛 404，Exception Filter 统一兜底）
  await runCase('场景 4：订单不存在（Service 抛错 -> Exception Filter）', handleRequest, {
    method: 'GET',
    path: '/orders/999',
    headers: { 'x-token': 'vip-token' },
    params: { id: '999' },
  });

  console.log('\n=== AOP 请求生命周期实验结束 ===');
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exit(1);
});
