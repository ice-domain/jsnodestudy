/**
 * 实验 01：手写迷你 IoC 容器与 DI 依赖注入（零第三方依赖）
 *
 * 运行：node 03-web-services/02-nestjs-architecture/01-ioc-and-di-container.js
 *
 * 演示内容：
 * 1. 紧耦合反例：在类里直接 new 依赖，换实现或写测试都得改业务代码
 * 2. 手写迷你 IoCContainer（支持 useClass / useValue / useFactory）
 * 3. 单例（singleton）vs 瞬态（transient）作用域验证
 * 4. 一键把真实数据库换成 Mock 测试库，OrderService 一行代码不改
 * 5. 循环依赖检测（A -> B -> A），避免无限递归爆栈
 */

// ==================== 第一部分：紧耦合反例 ====================
class HardCodedMySQLRepo {
  findById(id) {
    return { id, item: '机械键盘（来自写死的 MySQL）' };
  }
}

class TightlyCoupledOrderService {
  constructor() {
    // 踩坑：自己 new 依赖！以后想换成 Postgres 或测试 Mock，必须直接改这里的代码
    this.repo = new HardCodedMySQLRepo();
  }

  getOrder(id) {
    return this.repo.findById(id);
  }
}

// ==================== 第二部分：手写迷你 IoC 容器 ====================
class IoCContainer {
  constructor() {
    // 注册表：保存每个 token 对应的创建配方（provider）
    this.providers = new Map();
    // 单例缓存：NestJS 默认大部分 Provider 都是单例（Singleton），全局复用同一个实例
    this.singletons = new Map();
  }

  register(token, provider) {
    this.providers.set(token, {
      scope: 'singleton',
      deps: [],
      ...provider,
    });
    // 重新注册时清掉旧单例缓存，方便测试环境替换实现
    this.singletons.delete(token);
    return this;
  }

  resolve(token, resolving = new Set()) {
    const provider = this.providers.get(token);
    if (!provider) {
      throw new Error(`IoC 容器中找不到依赖 "${token}"，请先 register()！`);
    }

    // 已经是单例且缓存过，直接复用
    if (provider.scope === 'singleton' && this.singletons.has(token)) {
      return this.singletons.get(token);
    }

    // 踩坑重点：循环依赖检测！如果没有这个判断，A->B->A 会无限递归直到爆栈
    if (resolving.has(token)) {
      const cycle = [...resolving, token].join(' -> ');
      throw new Error(`检测到循环依赖: ${cycle}`);
    }

    let instance;

    if ('useValue' in provider) {
      // 直接注入配置对象或常量
      instance = provider.useValue;
    } else {
      resolving.add(token);
      try {
        // 先递归解析所有声明的依赖（模拟 NestJS 根据构造函数参数类型自动解析）
        const depInstances = provider.deps.map((depToken) =>
          this.resolve(depToken, resolving)
        );

        if ('useFactory' in provider) {
          instance = provider.useFactory(...depInstances);
        } else if ('useClass' in provider) {
          instance = new provider.useClass(...depInstances);
        } else {
          throw new Error(`"${token}" 的 provider 配置不合法`);
        }
      } finally {
        // 解析完毕要移出集合，避免正常的菱形依赖（A->B, A->C, B->D, C->D）被误判为循环依赖！
        resolving.delete(token);
      }
    }

    if (provider.scope === 'singleton') {
      this.singletons.set(token, instance);
    }

    return instance;
  }
}

// ==================== 第三部分：面向依赖注入的业务类 ====================
class MySQLOrderRepository {
  constructor(config) {
    this.config = config;
    this.instanceId = Math.random().toString(16).slice(2, 6);
  }

  findById(id) {
    return {
      id,
      item: '降噪耳机',
      source: `MySQL@${this.config.host} (inst=${this.instanceId})`,
    };
  }
}

class InMemoryMockRepository {
  constructor() {
    this.data = new Map([[101, { id: 101, item: '测试商品', source: 'MockMemory' }]]);
  }

  findById(id) {
    return this.data.get(id) || null;
  }
}

class RequestIdGenerator {
  constructor() {
    // 每次 new 都会生成新 id，适合用来演示 transient 瞬态作用域
    this.id = `req-${Math.random().toString(16).slice(2, 8)}`;
  }
}

// 注意！OrderService 内部没有任何 new，只通过构造函数“声明需要什么依赖”（DI）
class OrderService {
  constructor(repo, notifier) {
    this.repo = repo;
    this.notifier = notifier;
  }

  getOrder(id) {
    const order = this.repo.findById(id);
    if (order) {
      this.notifier.send(`查询了订单 #${id}`);
    }
    return order;
  }
}

// 模拟循环依赖的两个服务
class ServiceA {
  constructor(serviceB) {
    this.serviceB = serviceB;
  }
}
class ServiceB {
  constructor(serviceA) {
    this.serviceA = serviceA;
  }
}

function main() {
  console.log('=== 1. 紧耦合反例 ===');
  const oldSvc = new TightlyCoupledOrderService();
  console.log('紧耦合查询结果:', oldSvc.getOrder(1));

  console.log('\n=== 2. 生产环境 IoC 容器装配（真实实现） ===');
  const prodContainer = new IoCContainer();
  prodContainer
    .register('Config', {
      useValue: { host: 'db.prod.local', port: 3306 },
    })
    .register('OrderRepo', {
      useClass: MySQLOrderRepository,
      deps: ['Config'],
      scope: 'singleton',
    })
    .register('Notifier', {
      useFactory: (config) => ({
        send: (msg) => console.log(`  [真实通知 -> ${config.host}] ${msg}`),
      }),
      deps: ['Config'],
    })
    .register('OrderService', {
      useClass: OrderService,
      deps: ['OrderRepo', 'Notifier'],
    })
    .register('RequestId', {
      useClass: RequestIdGenerator,
      scope: 'transient', // 每次 resolve 都新建实例
    });

  const prodOrderSvc = prodContainer.resolve('OrderService');
  console.log('生产查询结果:', prodOrderSvc.getOrder(101));

  // 验证 Singleton vs Transient
  const repo1 = prodContainer.resolve('OrderRepo');
  const repo2 = prodContainer.resolve('OrderRepo');
  const reqId1 = prodContainer.resolve('RequestId');
  const reqId2 = prodContainer.resolve('RequestId');
  console.log('OrderRepo 是否单例 (repo1 === repo2):', repo1 === repo2);
  console.log(
    `RequestId 是否瞬态 (id1 !== id2): ${reqId1.id !== reqId2.id} (${reqId1.id} vs ${reqId2.id})`
  );

  console.log('\n=== 3. 测试环境一键替换为 Mock（OrderService 一行代码没改！） ===');
  const sentMessages = [];
  const testContainer = new IoCContainer();
  testContainer
    .register('OrderRepo', { useClass: InMemoryMockRepository })
    .register('Notifier', {
      useValue: {
        send: (msg) => sentMessages.push(msg),
      },
    })
    .register('OrderService', {
      useClass: OrderService,
      deps: ['OrderRepo', 'Notifier'],
    });

  const testOrderSvc = testContainer.resolve('OrderService');
  console.log('测试查询结果:', testOrderSvc.getOrder(101));
  console.log('断言 Mock 收到的通知:', sentMessages);

  console.log('\n=== 4. 踩坑演示：循环依赖检测 ===');
  const cycleContainer = new IoCContainer();
  cycleContainer
    .register('ServiceA', { useClass: ServiceA, deps: ['ServiceB'] })
    .register('ServiceB', { useClass: ServiceB, deps: ['ServiceA'] });

  try {
    cycleContainer.resolve('ServiceA');
  } catch (err) {
    console.log('容器成功拦截:', err.message);
  }

  console.log('\n=== IoC / DI 实验结束 ===');
}

main();
