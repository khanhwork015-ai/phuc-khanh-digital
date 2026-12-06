import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

type Element = { type: string | ((props: Record<string, unknown>) => Element); props: Record<string, unknown> };
type Progress = { creating: number; created: number; activeRequest: Record<string, unknown> | null;
  knownRequest: { id: string; status: string } | null; canResolve: boolean };

function fixture() {
  let cursor = 0;
  const hooks: unknown[] = [];
  const effects: Array<() => void> = [];
  const posts: Array<{ requestId: string; count: number; note: string }> = [];
  const queries: URL[] = [];
  const state: { progress: Progress; postStatus: number; postBody: Record<string, unknown> } = {
    progress: { creating: 0, created: 0, activeRequest: null, knownRequest: null, canResolve: true },
    postStatus: 502, postBody: { ok: false, retryable: false, message: "fixture unknown" },
  };
  const jsx = (type: Element["type"], props: Record<string, unknown>) => ({ type, props });
  const depsEqual = (first: unknown[], second: unknown[]) => first.length === second.length && first.every((value, i) => Object.is(value, second[i]));
  const react = {
    useState(initial: unknown) {
      const slot = cursor++;
      if (!(slot in hooks)) hooks[slot] = initial;
      return [hooks[slot], (next: unknown) => { hooks[slot] = next; }];
    },
    useRef(initial: unknown) {
      const slot = cursor++;
      if (!(slot in hooks)) hooks[slot] = { current: initial };
      return hooks[slot];
    },
    useCallback(callback: unknown, deps: unknown[]) {
      const slot = cursor++;
      const previous = hooks[slot] as { deps: unknown[]; callback: unknown } | undefined;
      if (!previous || !depsEqual(previous.deps, deps)) hooks[slot] = { deps, callback };
      return (hooks[slot] as { callback: unknown }).callback;
    },
    useEffect(callback: () => void, deps: unknown[]) {
      const slot = cursor++;
      const previous = hooks[slot] as unknown[] | undefined;
      if (!previous || !depsEqual(previous, deps)) { hooks[slot] = deps; effects.push(callback); }
    },
  };
  const dependencies: Record<string, unknown> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "lucide-react": { Loader2: "icon", RefreshCw: "icon", Sparkles: "icon", X: "icon" },
    "./ReviewContentStudioButton": { ReviewContentStudioButton: () => null } };
  const output = ts.transpileModule(readFileSync("src/components/review/CreateContentButton.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mod = { exports: {} as { CreateContentButton: (props: Record<string, unknown>) => Element } };
  vm.runInNewContext("(function(require,module,exports){" + output + "\n})", {
    crypto, URL, console, document: { body: { style: {} } }, window: { setInterval: () => 1, clearInterval() {} },
    fetch: async (url: string, options?: { method?: string; body?: string }) => {
      if (options?.method === "POST") {
        posts.push(JSON.parse(options.body!));
        return { ok: state.postStatus >= 200 && state.postStatus < 300, status: state.postStatus, json: async () => state.postBody };
      }
      queries.push(new URL(url, "https://fixture.test"));
      return { ok: true, json: async () => ({ ok: true, ...state.progress }) };
    },
  })((name: string) => {
    assert.ok(Object.hasOwn(dependencies, name), "Unexpected component dependency: " + name);
    return dependencies[name];
  }, mod, mod.exports);
  const root = mod.exports.CreateContentButton({ customerId: "brand-a", onChanged: async () => {} });
  function render() {
    cursor = 0;
    const tree = (root.type as (props: Record<string, unknown>) => Element)(root.props);
    while (effects.length) effects.shift()!();
    return tree;
  }
  function find(predicate: (element: Element) => boolean, node: unknown = render()): Element {
    if (node && typeof node === "object" && "type" in node) {
      const element = node as Element;
      if (predicate(element)) return element;
      const children = element.props.children;
      for (const child of Array.isArray(children) ? children : [children]) {
        try { return find(predicate, child); } catch { /* Search remaining sibling elements. */ }
      }
    }
    throw new Error("Component element not found");
  }
  const flush = async () => { await new Promise<void>((resolve) => setImmediate(resolve)); render(); };
  const submit = async () => {
    const form = find((element) => element.type === "form");
    await (form.props.onSubmit as (event: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} });
    await flush();
  };
  const refresh = async () => {
    const button = find((element) => element.type === "button" && (element.props.children as unknown[])?.includes("Kiểm tra tiến độ"));
    (button.props.onClick as () => void)(); await flush();
  };
  const submitDisabled = () => Boolean(find((element) => element.type === "button" && element.props.type === "submit").props.disabled);
  render();
  return { state, posts, queries, flush, submit, refresh, submitDisabled };
}

test("unknown batch completion clears its old ID before the next identical batch", async () => {
  const f = fixture();
  await f.flush();
  await f.submit();
  assert.equal(f.posts.length, 1);
  const id = f.posts[0].requestId;
  f.state.progress = { creating: 1, created: 0, knownRequest: { id, status: "submitting" }, canResolve: true,
    activeRequest: { id, requestedCount: 1, created: 0, status: "submitting", jobId: "", needsReconciliation: false } };
  await f.refresh();
  f.state.progress = { creating: 0, created: 1, activeRequest: null, knownRequest: { id, status: "completed" }, canResolve: true };
  await f.refresh();
  assert.equal(f.submitDisabled(), false);
  await f.submit();
  assert.equal(f.posts.length, 2);
  assert.notEqual(f.posts[1].requestId, id, "a new batch must not reuse a completed request ID");
  assert.equal(f.posts[1].count, f.posts[0].count);
  assert.equal(f.posts[1].note, f.posts[0].note);
});

test("an empty active list cannot unlock a delayed unknown request without its terminal state", async () => {
  const f = fixture();
  await f.flush();
  await f.submit();
  const id = f.posts[0].requestId;
  await f.refresh();
  assert.equal(f.submitDisabled(), true, "unknown delivery must remain blocked even before its request is visible");
  assert.equal(f.queries.at(-1)?.searchParams.get("requestId"), id);
  await f.submit();
  assert.equal(f.posts.length, 1, "no second payload may be sent while the original is unresolved");
  f.state.progress.knownRequest = { id: crypto.randomUUID(), status: "completed" };
  await f.refresh();
  assert.equal(f.submitDisabled(), true, "a different request's completion cannot resolve the unknown batch");
  f.state.progress.knownRequest = { id, status: "failed" };
  await f.refresh();
  assert.equal(f.submitDisabled(), false);
});

test("definitive pre-dispatch rejection permits a fresh batch after progress recovers", async () => {
  const f = fixture();
  f.state.postStatus = 503;
  f.state.postBody = { ok: false, retryable: true, message: "Javis chưa kết nối; yêu cầu chưa được gửi." };
  await f.flush();
  await f.submit();
  assert.equal(f.submitDisabled(), false);
  const id = f.posts[0].requestId;
  await f.submit();
  assert.equal(f.posts.length, 2);
  assert.notEqual(f.posts[1].requestId, id);
});

test("authentication and PIN denial cannot leave an unsent batch stuck after unlocking", async () => {
  for (const status of [401, 403]) {
    const f = fixture();
    f.state.postStatus = status;
    f.state.postBody = { ok: false, message: "Phiên web cần mở khóa." };
    await f.flush();
    await f.submit();
    assert.equal(f.submitDisabled(), false, String(status));
    await f.submit();
    assert.equal(f.posts.length, 2, String(status));
    assert.notEqual(f.posts[1].requestId, f.posts[0].requestId);
  }
});
