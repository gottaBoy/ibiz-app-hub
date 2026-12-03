import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import test, { afterEach, mock } from 'node:test';

const componentRoot = new URL('../components/ibiz-next-vue3/', import.meta.url);
const require = createRequire(new URL('package.json', componentRoot));
const Vue = require('vue');
const { createI18n } = require('vue-i18n');
const { isNil } = require('ramda');
const ts = require('typescript');
const read = name => fs.readFileSync(new URL(`src/${name}`, componentRoot), 'utf8');
const compiled = (source, jsx = false) => ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    ...(jsx ? { jsx: ts.JsxEmit.React, jsxFactory: 'Vue.h' } : {}),
  },
}).outputText;
const helper = {};
vm.compileFunction(compiled(read('common/pagination/pagination-range.ts')), ['exports'])(helper);
const { getPaginationRange } = helper;
const plainRange = (...values) => ({ ...getPaginationRange(...values) });

function paginationMessages(language) {
  const source = ts.createSourceFile(
    'locale.ts', read(`locale/${language}/index.ts`), ts.ScriptTarget.Latest, true,
  );
  const exported = source.statements.find(ts.isExportAssignment);
  const property = (object, name) => object.properties.find(
    item => ts.isPropertyAssignment(item) && item.name.getText(source) === name,
  );
  const component = property(exported.expression, 'component');
  const pagination = property(component.initializer, 'pagination');
  return vm.compileFunction(`return (${pagination.initializer.getText(source)});`)();
}

// Render the actual component with Vue VNodes, without loading app controllers or services.
const exports = {};
vm.compileFunction(compiled(read('common/pagination/pagination.tsx'), true),
  ['exports', 'require', 'Vue'])(exports, name => {
    if (name === 'vue') return Vue;
    if (name === 'ramda') return { isNil };
    if (name === '@ibiz-template/core') return { showTitle: text => text };
    if (name === '@ibiz-template/vue3-util') {
      return { useNamespace: () => ({
        b: suffix => `ibiz-pagination${suffix ? `-${suffix}` : ''}`,
      }) };
    }
    if (name === './pagination-range') return { getPaginationRange };
    if (name === './pagination.scss') return {};
    throw new Error(`Unexpected pagination dependency: ${name}`);
  }, Vue);
const component = exports.IBizPagination;
const i18n = createI18n({
  legacy: false, locale: 'en',
  messages: Object.fromEntries(['en', 'zh-CN'].map(language => [language, {
    app: { refresh: language === 'en' ? 'Refresh' : '刷新' },
    component: { pagination: paginationMessages(language) },
  }])),
});
const previousIbiz = globalThis.ibiz;
function harness(input = {}) {
  globalThis.ibiz = { i18n: { t: i18n.global.t } };
  const props = Vue.reactive({ total: 0, curPage: 1, size: 20, mode: 'default', ...input });
  const emit = mock.fn();
  const state = component.setup(props, { emit });
  const context = Vue.proxyRefs({ ...Vue.toRefs(props), ...state });
  const render = () => component.render.call(context);
  const pagination = () => render().children[0];
  return { props, emit, render, pagination };
}
function text(value) {
  if (Array.isArray(value)) return value.map(text).join('');
  if (value && typeof value === 'object') return text(value.children);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}
afterEach(() => {
  i18n.global.locale.value = 'en';
  if (previousIbiz === undefined) delete globalThis.ibiz;
  else globalThis.ibiz = previousIbiz;
});

for (const [total, page, size, start, end] of [
  [0, 1, 20, 0, 0], [1, 1, 20, 1, 1], [20, 1, 20, 1, 20],
  [21, 1, 20, 1, 20], [21, 2, 20, 21, 21], [45, 3, 20, 41, 45],
  [21, 3, 20, 0, 0], [21, 0, 20, 1, 20],
]) {
  test(`display bounds total ${total} page ${page} size ${size}`, () => {
    assert.deepEqual(plainRange(total, page, size), { total, start, end });
  });
}

test('invalid numeric inputs are display-only, finite and bounded', () => {
  for (const total of [NaN, Infinity, -Infinity, -1, 'unsafe <script>']) {
    assert.deepEqual(plainRange(total, 1, 20), { start: 0, end: 0, total: 0 });
  }
  for (const size of [0, -20, NaN, Infinity]) {
    assert.deepEqual(plainRange(21, 1, size), { start: 0, end: 0, total: 21 });
  }
  assert.deepEqual(plainRange(21.9, 2.9, 20.9), { start: 21, end: 21, total: 21 });
  for (const page of [NaN, Infinity, -Infinity, -1]) {
    assert.deepEqual(plainRange(21, page, 20), { start: 1, end: 20, total: 21 });
  }
  assert.deepEqual(plainRange(Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE),
    { start: 0, end: 0, total: Number.MAX_SAFE_INTEGER });
});

test('the real default component never shows an empty 1-20 range', () => {
  assert.equal(text(harness().render()), 'Showing 0-0 of 0');
});

for (const [language, total, page, ranged, count] of [
  ['en', 0, 1, 'Showing 0-0 of 0', 'Total: 0'],
  ['en', 1, 1, 'Showing 1-1 of 1', 'Total: 1'],
  ['en', 21, 2, 'Showing 21-21 of 21', 'Total: 21'],
  ['en', 45, 3, 'Showing 41-45 of 45', 'Total: 45'],
  ['en', 21, 3, 'Showing 0-0 of 21', 'Total: 21'],
  ['zh-CN', 0, 1, '显示 0-0 条，共 0 条数据', '共 0 条数据'],
  ['zh-CN', 1, 1, '显示 1-1 条，共 1 条数据', '共 1 条数据'],
  ['zh-CN', 45, 3, '显示 41-45 条，共 45 条数据', '共 45 条数据'],
]) {
  test(`actual default/simple localized summaries: ${language} total ${total} page ${page}`, () => {
    i18n.global.locale.value = language;
    assert.equal(text(harness({ total, curPage: page }).render()), ranged);
    assert.equal(text(harness({ total, curPage: page, mode: 'simple' }).render()), count);
  });
}

test('unknown or mismatched totalPages retains count-only and original navigation props', () => {
  for (const totalPages of [-1, 0, 3, NaN]) {
    const context = harness({ total: 21, curPage: 2, totalPages, popperClass: 'native-menu' });
    const vnode = context.pagination();
    assert.equal(text(vnode), 'Total: 21');
    assert.equal(vnode.props['page-count'], totalPages);
    assert.equal(vnode.props['current-page'], 2);
    assert.equal(vnode.props['page-size'], 20);
    assert.equal(vnode.props['popper-class'], 'native-menu');
  }
  assert.equal(text(harness({ total: 21, curPage: 2, totalPages: 2 }).render()),
    'Showing 21-21 of 21');
  const nullable = harness({ total: 21, curPage: 2, totalPages: null });
  assert.equal(text(nullable.render()), 'Showing 21-21 of 21');
  assert.equal(nullable.pagination().props['page-count'], null);
});

test('page changes, page size, refresh and input propagation keep their native event contract', () => {
  assert.deepEqual(component.emits, ['change', 'pageSizeChange', 'pageRefresh']);
  assert.equal(component.props.mode.default, 'default');
  const context = harness({ total: 45, curPage: 2 });
  const vnode = context.pagination();
  assert.equal(vnode.props.layout, 'slot, prev, pager, next, sizes, jumper');
  assert.deepEqual([...vnode.props['page-sizes']], [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  vnode.props['onUpdate:currentPage'](3);
  vnode.props['onUpdate:pageSize'](10);
  const refresh = vnode.children[0].children[0];
  refresh.props.onClick();
  const stopPropagation = mock.fn();
  vnode.props.onChange({ stopPropagation });
  assert.deepEqual(context.emit.mock.calls.map(call => call.arguments),
    [['change', 3], ['pageSizeChange', 10], ['pageRefresh']]);
  assert.equal(stopPropagation.mock.callCount(), 1);
  assert.equal(context.props.curPage, 2);
  assert.equal(context.props.size, 20);
  const simple = harness({ mode: 'simple' });
  assert.equal(simple.pagination().props.layout, 'slot, prev, pager, next');
  simple.pagination().props['onUpdate:currentPage'](2);
  simple.pagination().props['onUpdate:pageSize'](50);
  assert.deepEqual(simple.emit.mock.calls.map(call => call.arguments),
    [['change', 2], ['pageSizeChange', 50]]);
});

test('fresh and reactive renders use native locale and props without modifying the input', () => {
  const context = harness({ total: 45, curPage: 3 });
  const original = JSON.stringify(context.props);
  assert.equal(text(context.render()), 'Showing 41-45 of 45');
  assert.equal(JSON.stringify(context.props), original);
  i18n.global.locale.value = 'zh-CN';
  assert.equal(text(context.render()), '显示 41-45 条，共 45 条数据');
  assert.equal(text(harness({ total: 45, curPage: 3 }).render()), '显示 41-45 条，共 45 条数据');
  context.props.total = 0;
  assert.equal(text(context.render()), '显示 0-0 条，共 0 条数据');
  assert.equal(context.props.curPage, 3);
});
