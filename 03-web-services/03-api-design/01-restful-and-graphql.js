/**
 * 实验 01：RESTful API 最佳实践 vs 迷你 GraphQL 按需查询
 *
 * 学习目标：
 * 1. 用原生 node:http 实现符合规范的 RESTful API（复数名词、HTTP 方法、状态码、分页筛选、PUT vs PATCH）。
 * 2. 手写一个不依赖第三方包的迷你 GraphQL 引擎（POST /graphql），对比：
 *    - REST 的“过度获取（Over-fetching）”与“获取不足（Under-fetching / N+1）”
 *    - GraphQL 的“按需选字段”与“单请求嵌套关联解析”
 * 3. 所有请求用 Node 内置 fetch 跑完后自动关闭 server，确保退出码为 0。
 *
 * 运行：node 03-web-services/03-api-design/01-restful-and-graphql.js
 */

'use strict';

const http = require('node:http');

// ==================== 内存模拟“数据库” ====================
// 用两张关联表（authors / books），方便后面直观演示 GraphQL 的嵌套关联解析
const authors = new Map([
  [1, { id: 1, name: '鲁迅', country: '中国', era: '现代' }],
  [2, { id: 2, name: 'Martin Kleppmann', country: '英国', era: '当代' }],
]);

const books = new Map([
  [
    1,
    {
      id: 1,
      title: '呐喊',
      authorId: 1,
      year: 1923,
      pages: 210,
      summary: '收录《狂人日记》《孔乙己》《阿Q正传》等短篇小说。',
    },
  ],
  [
    2,
    {
      id: 2,
      title: '数据密集型应用系统设计',
      authorId: 2,
      year: 2017,
      pages: 616,
      summary: '系统讲解可靠性、可扩展性、复制、分片与事务。',
    },
  ],
  [
    3,
    {
      id: 3,
      title: '彷徨',
      authorId: 1,
      year: 1926,
      pages: 224,
      summary: '收录《祝福》《伤逝》等经典作品。',
    },
  ],
]);

let nextBookId = 4;

// ==================== 通用工具函数 ====================
function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

// 踩坑备忘：RESTful 报错别永远返回 200！应该用真实的 HTTP 状态码 + 统一错误结构
function sendError(res, statusCode, code, message) {
  sendJson(res, statusCode, {
    error: { code, message },
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

// ==================== 迷你 GraphQL 解析与执行器 ====================
// 为什么自己写？不装第三方包也能看清 GraphQL 的本质：
// 客户端传一段“查询结构树”，服务端按字段名递归调用 Resolver，只拼出你要求的字段！
function tokenize(source) {
  const tokens = [];
  const regex = /\s*([{}():,]|"[^"]*"|-?\d+|[A-Za-z_][A-Za-z0-9_]*)\s*/gy;
  let match;
  let pos = 0;
  while (pos < source.length) {
    regex.lastIndex = pos;
    match = regex.exec(source);
    if (!match) {
      throw new Error(`GraphQL 语法错误，位置 ${pos}: ${source.slice(pos, pos + 10)}`);
    }
    tokens.push(match[1]);
    pos = regex.lastIndex;
  }
  return tokens;
}

function parseValue(token) {
  if (token.startsWith('"') && token.endsWith('"')) {
    return token.slice(1, -1);
  }
  if (/^-?\d+$/.test(token)) {
    return Number(token);
  }
  if (token === 'true') return true;
  if (token === 'false') return false;
  return token;
}

function parseGraphQL(source) {
  const tokens = tokenize(source);
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const expect = (expected) => {
    const tok = next();
    if (tok !== expected) {
      throw new Error(`期望 "${expected}"，但收到 "${tok}"`);
    }
  };

  function parseSelectionSet() {
    expect('{');
    const fields = [];
    while (peek() !== '}') {
      if (peek() === undefined) throw new Error('缺少闭合的 "}"');
      const name = next();
      const args = {};
      if (peek() === '(') {
        next();
        while (peek() !== ')') {
          const argName = next();
          expect(':');
          args[argName] = parseValue(next());
          if (peek() === ',') next();
        }
        expect(')');
      }
      let selectionSet = null;
      if (peek() === '{') {
        selectionSet = parseSelectionSet();
      }
      fields.push({ name, args, selectionSet });
    }
    expect('}');
    return fields;
  }

  let operation = 'query';
  if (peek() === 'query' || peek() === 'mutation') {
    operation = next();
  }
  const selectionSet = parseSelectionSet();
  return { operation, selectionSet };
}

// 定义 Resolver（字段解析函数）
const resolvers = {
  Query: {
    books: (_parent, args) => {
      let list = [...books.values()];
      if (args.authorId !== undefined) {
        list = list.filter((b) => b.authorId === args.authorId);
      }
      return list;
    },
    book: (_parent, args) => books.get(args.id) ?? null,
  },
  Mutation: {
    addBook: (_parent, args) => {
      if (!args.title || !authors.has(args.authorId)) {
        throw new Error('缺少 title 或 authorId 不存在');
      }
      const created = {
        id: nextBookId++,
        title: args.title,
        authorId: args.authorId,
        year: args.year ?? 2026,
        pages: args.pages ?? 0,
        summary: args.summary ?? '暂无简介',
      };
      books.set(created.id, created);
      return created;
    },
  },
  // 嵌套关联字段：只有客户端真的写了 author { ... } 时才会执行这里！
  Book: {
    author: (book) => authors.get(book.authorId) ?? null,
  },
};

function executeSelection(parent, typeName, selectionSet) {
  if (parent === null || parent === undefined) return null;
  const result = {};
  const typeResolvers = resolvers[typeName] ?? {};

  for (const field of selectionSet) {
    const resolver = typeResolvers[field.name];
    const value = resolver ? resolver(parent, field.args) : parent[field.name];

    if (value === undefined) {
      throw new Error(`类型 ${typeName} 上不存在字段 "${field.name}"`);
    }

    if (field.selectionSet) {
      // 简单推断嵌套类型（数组或单个对象）
      const nestedType = field.name === 'author' ? 'Author' : 'Book';
      result[field.name] = Array.isArray(value)
        ? value.map((item) => executeSelection(item, nestedType, field.selectionSet))
        : executeSelection(value, nestedType, field.selectionSet);
    } else {
      result[field.name] = value;
    }
  }
  return result;
}

// ==================== HTTP 路由处理 ====================
async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const { pathname, searchParams } = url;
  const method = req.method;

  // ---------- 1) RESTful: GET /api/books（支持筛选与分页） ----------
  if (method === 'GET' && pathname === '/api/books') {
    const authorIdParam = searchParams.get('authorId');
    const page = Math.max(1, Number(searchParams.get('page') ?? 1));
    const limit = Math.max(1, Number(searchParams.get('limit') ?? 10));

    let items = [...books.values()];
    if (authorIdParam !== null) {
      const authorId = Number(authorIdParam);
      if (Number.isNaN(authorId)) {
        return sendError(res, 400, 'BAD_REQUEST', 'authorId 必须是数字');
      }
      items = items.filter((b) => b.authorId === authorId);
    }

    const total = items.length;
    const start = (page - 1) * limit;
    const paged = items.slice(start, start + limit);

    return sendJson(res, 200, {
      data: paged,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }

  // ---------- 2) RESTful: POST /api/books（返回 201 Created + Location） ----------
  if (method === 'POST' && pathname === '/api/books') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendError(res, 400, 'INVALID_JSON', '请求体不是合法的 JSON');
    }

    if (!body.title || !body.authorId) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'title 和 authorId 为必填项');
    }
    if (!authors.has(body.authorId)) {
      return sendError(res, 400, 'AUTHOR_NOT_FOUND', `作者 ${body.authorId} 不存在`);
    }
    // 检查书名是否重复，演示 409 Conflict
    const duplicated = [...books.values()].some((b) => b.title === body.title);
    if (duplicated) {
      return sendError(res, 409, 'DUPLICATE_TITLE', `书籍《${body.title}》已存在`);
    }

    const created = {
      id: nextBookId++,
      title: body.title,
      authorId: body.authorId,
      year: body.year ?? 2026,
      pages: body.pages ?? 0,
      summary: body.summary ?? '暂无简介',
    };
    books.set(created.id, created);

    return sendJson(res, 201, { data: created }, { Location: `/api/books/${created.id}` });
  }

  // ---------- 3) RESTful: /api/books/:id（GET / PUT / PATCH / DELETE） ----------
  const bookMatch = pathname.match(/^\/api\/books\/(\d+)$/);
  if (bookMatch) {
    const id = Number(bookMatch[1]);
    const existing = books.get(id);
    if (!existing) {
      return sendError(res, 404, 'BOOK_NOT_FOUND', `找不到 id=${id} 的书籍`);
    }

    if (method === 'GET') {
      return sendJson(res, 200, { data: existing });
    }

    if (method === 'PUT') {
      // PUT 是全量替换：必须提供完整的核心字段，否则会被视为缺失或被默认值覆盖
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        return sendError(res, 400, 'INVALID_JSON', '请求体不是合法的 JSON');
      }
      if (!body.title || !body.authorId || body.year === undefined || body.pages === undefined) {
        return sendError(
          res,
          400,
          'PUT_REQUIRES_FULL_RESOURCE',
          'PUT 用于全量替换，请传入 title/authorId/year/pages；若只想改部分字段请用 PATCH'
        );
      }
      const replaced = {
        id,
        title: body.title,
        authorId: body.authorId,
        year: body.year,
        pages: body.pages,
        summary: body.summary ?? '',
      };
      books.set(id, replaced);
      return sendJson(res, 200, { data: replaced });
    }

    if (method === 'PATCH') {
      // PATCH 是局部更新：只覆盖请求体里传入的字段
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        return sendError(res, 400, 'INVALID_JSON', '请求体不是合法的 JSON');
      }
      const allowedFields = ['title', 'year', 'pages', 'summary'];
      const updated = { ...existing };
      for (const key of allowedFields) {
        if (body[key] !== undefined) updated[key] = body[key];
      }
      books.set(id, updated);
      return sendJson(res, 200, { data: updated });
    }

    if (method === 'DELETE') {
      books.delete(id);
      // 204 No Content 规范上不返回响应体
      res.writeHead(204);
      return res.end();
    }
  }

  // ---------- 4) GraphQL: 单一端点 POST /graphql ----------
  if (method === 'POST' && pathname === '/graphql') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { errors: [{ message: '无效 JSON' }] });
    }

    try {
      const ast = parseGraphQL(body.query ?? '');
      const rootType = ast.operation === 'mutation' ? 'Mutation' : 'Query';
      const data = executeSelection({}, rootType, ast.selectionSet);
      // 踩坑备忘：GraphQL 的查询错误通常也返回 HTTP 200，把错误放在 errors 数组里
      return sendJson(res, 200, { data });
    } catch (err) {
      return sendJson(res, 200, { data: null, errors: [{ message: err.message }] });
    }
  }

  sendError(res, 404, 'ROUTE_NOT_FOUND', `未找到路由 ${method} ${pathname}`);
}

// ==================== 启动服务并运行自检对比 ====================
async function runDemo() {
  const server = http.createServer(handleRequest);
  // 监听端口 0：由操作系统分配空闲端口，避免端口冲突
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log(`=== 1. RESTful API 规范演示 (${baseUrl}) ===`);

    // 列表筛选 + 分页
    const listRes = await fetch(`${baseUrl}/api/books?authorId=1&page=1&limit=2`);
    const listJson = await listRes.json();
    console.log(`GET /api/books?authorId=1 -> 状态码 ${listRes.status}, 字节数=${JSON.stringify(listJson).length}`);
    console.log('  注意：哪怕首页只想显示书名，REST 还是把 year/pages/summary 全返回了（Over-fetching）');

    // 新增资源：201 + Location
    const createRes = await fetch(`${baseUrl}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '野草', authorId: 1, year: 1927, pages: 120 }),
    });
    const created = await createRes.json();
    console.log(
      `POST /api/books -> 状态码 ${createRes.status}, Location=${createRes.headers.get('location')}, id=${created.data.id}`
    );

    // 重复创建：409 Conflict
    const dupRes = await fetch(`${baseUrl}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '野草', authorId: 1 }),
    });
    console.log(`重复 POST /api/books -> 状态码 ${dupRes.status}, 错误=${(await dupRes.json()).error.code}`);

    // PUT 少传字段 vs PATCH 局部更新
    const putFailRes = await fetch(`${baseUrl}/api/books/${created.data.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '野草（误用PUT）' }),
    });
    console.log(`PUT 局部字段 -> 状态码 ${putFailRes.status}, 错误=${(await putFailRes.json()).error.code}`);

    const patchRes = await fetch(`${baseUrl}/api/books/${created.data.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: '散文诗集，更新于 PATCH' }),
    });
    const patched = await patchRes.json();
    console.log(`PATCH 局部更新 -> 状态码 ${patchRes.status}, title 保留="${patched.data.title}", summary="${patched.data.summary}"`);

    // DELETE 返回 204 No Content
    const delRes = await fetch(`${baseUrl}/api/books/${created.data.id}`, { method: 'DELETE' });
    console.log(`DELETE /api/books/${created.data.id} -> 状态码 ${delRes.status}, 空响应体=${(await delRes.text()) === ''}`);

    // 查询不存在资源：404
    const notFoundRes = await fetch(`${baseUrl}/api/books/999`);
    console.log(`GET /api/books/999 -> 状态码 ${notFoundRes.status}, 错误=${(await notFoundRes.json()).error.code}`);

    console.log('\n=== 2. GraphQL 按需查询与嵌套解析演示 ===');

    // 一次请求只拿 id/title，并顺便展开嵌套 author { name country }
    const gqlRes = await fetch(`${baseUrl}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `{
          books(authorId: 1) {
            id
            title
            author {
              name
              country
            }
          }
        }`,
      }),
    });
    const gqlJson = await gqlRes.json();
    console.log(`POST /graphql (query) -> 状态码 ${gqlRes.status}, 字节数=${JSON.stringify(gqlJson).length}`);
    console.log('  结果:', JSON.stringify(gqlJson));

    // Mutation 新增一本书并直接返回想要的新字段
    const mutRes = await fetch(`${baseUrl}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `mutation {
          addBook(title: "朝花夕拾", authorId: 1, year: 1928) {
            id
            title
            author { name }
          }
        }`,
      }),
    });
    console.log('POST /graphql (mutation) ->', JSON.stringify(await mutRes.json()));

    // 踩坑演示：GraphQL 字段写错时 HTTP 仍是 200，需要检查 JSON 里的 errors
    const badGqlRes = await fetch(`${baseUrl}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: '{ book(id: 1) { id notExistField } }',
      }),
    });
    console.log(
      `POST /graphql (错误查询) -> HTTP状态码=${badGqlRes.status} (注意仍是200!), body=${JSON.stringify(await badGqlRes.json())}`
    );
  } finally {
    // 关闭 HTTP keep-alive 连接并释放服务器，防止脚本挂起
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    console.log('\n服务器已安全关闭。');
  }
}

runDemo().catch((err) => {
  console.error('实验失败:', err);
  process.exitCode = 1;
});
