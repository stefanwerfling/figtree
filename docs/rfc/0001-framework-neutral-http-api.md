# RFC 0001: Framework-neutral HTTP handler API

- **Status:** Draft (proposal only, nothing implemented)
- **Date:** 2026-12-28
- **Context:** HTTP performance work, decision **B** (keep Express 5, optimize, prepare a neutral core API for the next major). See `CHANGELOG.md` and `bench/README.md`.

## 1. Problem

FigTree route handlers receive Express `Request` / `Response` objects directly:

```ts
export type DefaultRouteHandler<Header, Query, Path, Cookies, Body, Result, Session> = (
    request: Request,       // express
    response: Response,     // express
    data: {headers, params, query, cookies, session, body}
) => Promise<Result | DefaultHandlerReturn>;
```

As long as these types are part of the public API, every consumer project is bound to Express. Switching the HTTP engine (Fastify, plain `node:http`, or a Perry native build, where Express 5 does not run) would then break every route.

The measurements so far do **not** justify a framework switch. The Express framework itself is ~15 % of a FigTree request's CPU, and the session layer was the dominant cost. The goal of this RFC is therefore not a migration. It is to make one possible later without touching consumer code a second time.

## 2. How consumers use the API today

I scanned all local consumer checkouts under `~/Dokumente/Projekte/github`. That is 11 repositories with 157 `DefaultRoute` subclasses; consumers that are not checked out locally are missing.

**Handlers registered via `this._get` / `this._post` / `this._all`** (522 handlers):

| Handler uses … | Count | Share |
|---|---:|---:|
| neither `req` nor `res`, only `data` (or nothing) | 413 | 79 % |
| `req` only | 60 | 11 % |
| `res` only | 10 | 2 % |
| both | 39 | 7 % |

- `HandlerResultType.handled` (handler wrote the response itself) is returned 112 times.
- The `req` members used most are `body`, `header()`, `query`, `ip`, `headers`, `session`, `protocol`, `hostname` and `socket.remoteAddress`.
- On `res`, consumers use `status().json()` / `status().send()`, `set` / `setHeader` (mainly `Cache-Control` and `Content-Type`), `send`, `sendStatus`, `end`, `redirect`, `type` and `sendFile`.

**Other Express touchpoints:**

| Touchpoint | Where |
|---|---|
| `getExpressRouter()` overridden, raw `router.get/post(...)` with `(req: Request, res: Response)` | 22 files in 2 repos (imagonet 18, catastrum 4) |
| `HttpUpload` / `HttpFileStream` (take an Express `Response`) | 2 files |
| `WebSocketEndpoint`, `IHttpMiddlewareProvider`, `getSessionParser()`, `_limiterSkip/_limiterLimit/_limiterHandler` | 15 files |

**Conclusion:** 79 % of the handlers are already framework-neutral in practice. They only carry the Express types in an unused position. The real coupling sits in roughly 110 handlers that use `req` or `res`, plus two repositories that bypass `DefaultRoute` with a raw Express router.

## 3. Proposal

### 3.1 Neutral request / reply types

Two interfaces, **defined as structural subsets of the Express objects**. An Express `Request` *is* a `FigRequest` and an Express `Response` *is* a `FigReply`, without any wrapping:

```ts
export interface FigRequest {
    readonly method: string;
    readonly url: string;
    readonly path: string;
    readonly protocol: string;
    readonly hostname: string;
    readonly ip: string | undefined;
    readonly headers: IncomingHttpHeaders;
    header(name: string): string | undefined;
    readonly params: Record<string, string | string[]>;   // Express 5: wildcards give string[]
    readonly query: unknown;
    readonly cookies: Record<string, string> | undefined;
    readonly body: unknown;
    readonly session: FigSession;
    readonly socket: {readonly remoteAddress?: string;};
}

export interface FigReply {
    status(code: number): this;
    set(field: string, value: string | string[]): this;
    setHeader(name: string, value: number | string | readonly string[]): this;
    type(contentType: string): this;
    json(body: unknown): void;
    send(body?: unknown): void;
    sendStatus(code: number): void;
    redirect(url: string): void;
    end(): void;
    readonly headersSent: boolean;
}

export interface FigSession {
    readonly id: string;
    user?: unknown;
    save(cb?: (err?: unknown) => void): void;
    regenerate(cb: (err?: unknown) => void): void;
    destroy(cb: (err?: unknown) => void): void;
}
```

- **Members:** the interfaces only contain what consumers use according to section 2. Anything else stays reachable through an explicit escape hatch (section 3.4). Unused members are deliberately not offered.
- **Zero cost under Express:** because the Express objects satisfy the interfaces structurally, the Express engine passes `req` / `res` unchanged. There is no wrapper object and no extra allocation per request. A compile-time assertion in FigTree (`const _r: FigRequest = {} as express.Request;`) guarantees this stays true. Checked for this draft: the interfaces above compile against `@types/express` 5 and `express-session` under `strict`. The first attempt failed because Express 5 types path params as `string | string[]`.
- **Other engines:** a Fastify or `node:http` engine implements the interfaces with a thin adapter. That adapter costs one object per request, and only in that engine.

### 3.2 Handler signature

```ts
export type DefaultRouteHandler<Header, Query, Path, Cookies, Body, Result, Session> = (
    request: FigRequest,
    response: FigReply,
    data: {headers, params, query, cookies, session, body}
) => Promise<Result | DefaultHandlerReturn>;
```

The positional order stays the same on purpose:

- The 413 handlers that ignore `req` / `res` keep compiling unchanged.
- Handlers that annotate `req: Request` / `res: Response` need a type rename to `FigRequest` / `FigReply`. That is mechanical and can be done by a codemod. Under `strictFunctionTypes`, a handler parameter typed with the wider Express type no longer type-checks against the narrower interface.

An object-style signature (`({req, reply, data}) => …`) would be nicer, but it would touch all 522 handlers for no functional gain. **Not proposed.**

### 3.3 Helpers

- `HttpUpload.handleUpload(req, res, …)` and `HttpFileStream.responseStream/responseFile(…, response)` change to `FigRequest` / `FigReply`.
- `FigReply` gets a `stream(readable, contentType)` method. Every engine implements streaming differently, so the helpers must not call `pipe` on the raw response.

### 3.4 Escape hatch

```ts
// only available while running on the Express engine
protected _expressRouter(): express.Router;   // today: getExpressRouter()
FigRequest.raw / FigReply.raw                  // engine-native object, typed `unknown`
```

`getExpressRouter()` stays available with the Express engine for the two repositories that build their own router. Code that uses it remains Express-bound. That is a conscious, visible choice instead of the default.

For these cases a neutral alternative without schema validation:

```ts
this._route('GET', `${base}/ip/:ip`, async(req: FigRequest, reply: FigReply) => { … });
```

### 3.5 Middleware, rate limiter, WebSocket

These hooks are engine-specific by nature: middleware ordering, `upgrade` handling, the `express-rate-limit` store interface. They stay Express-typed in the Express engine and are **out of scope** for this RFC. A follow-up RFC defines neutral hooks (`onRequest(ctx)`, `limiterKey(req)`) only once a second engine is actually built.

## 4. Migration plan

| Step | Version | Breaking? | Content |
|---|---|---|---|
| 1 | 1.x minor | no | Export `FigRequest`, `FigReply`, `FigSession`, plus the compile-time assertions against Express. `DefaultRouteHandler` stays Express-typed. Docs and examples switch to the new types. |
| 2 | 1.x minor | no | Add `this._route(...)` and `FigReply.stream`. `HttpUpload` / `HttpFileStream` get overloads that accept `FigRequest` / `FigReply`. |
| 3 | 1.x minor | no | Opt-in strict mode: a generic default or a separate `NeutralDefaultRoute` base class whose handlers are typed with `FigRequest` / `FigReply`. Consumers can migrate route by route. |
| 4 | 2.0 major | **yes, type-only** | `DefaultRouteHandler` switches to `FigRequest` / `FigReply`. Codemod: `Request` → `FigRequest`, `Response` → `FigReply` in handler parameters. No runtime change under Express. |
| 5 | 2.x / 3.0 | depends | Optional second engine (Fastify or `node:http`) behind `BaseHttpServer`. Decided only on new measurements. |

Steps 1 to 3 cost nothing at runtime and break nothing. Step 4 is a pure type change.

## 5. Alternatives considered

| Alternative | Why not |
|---|---|
| Migrate to Fastify now | The measurements show Express is not the bottleneck. A migration would put security-relevant semantics at risk (helmet, CSRF, session, rate limit) for ~15 % of CPU at best. |
| Wrapper objects around Express `req` / `res` | One extra allocation per request with no benefit under Express. The structural-subset approach gives the same decoupling for free. |
| Object-style handler `({req, reply, data})` | Touches all 522 handlers instead of ~110, for no functional gain. |
| Re-export the full Express types under new names | Decouples nothing. Every Express member would become de facto FigTree API. |

## 6. Open questions

1. **`req.query` typing:** Express types it as `ParsedQs`, Fastify as `unknown`. The proposal says `unknown`. Handlers that read `req.query` directly instead of using `data.query` need a cast or a `querySchema`. That affects 10 route files with 52 direct `req.query` reads; is that acceptable?
2. **`res.sendFile`** (used once) and `res.redirect` with a status code: include them in `FigReply`, or route them through the escape hatch?
3. **Session API:** `FigSession` is shaped after `express-session`, which uses callbacks. Should the neutral API be promise-based (`await session.save()`)? That would be cleaner, but it means an adapter even under Express.
4. **Consumers outside the local checkouts:** the numbers in section 2 only cover locally checked-out repositories. Are there other consumers?
