import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { afterEach, mock } from 'node:test';

const root = new URL('../', import.meta.url);
const component = 'components/ibiz-next-vue3/';
const require = createRequire(new URL(`${component}package.json`, root));
const Vue = require('vue');
const floating = require('@floating-ui/dom');
const ts = require('typescript');
const sass = require('sass');
const { Window } = require('happy-dom');
const postcss = require('postcss');
const selectorParser = createRequire(require.resolve('postcss'))('postcss-selector-parser');
const read = name => fs.readFileSync(new URL(name, root), 'utf8');
const load = (name, imports = {}) => {
  const exports = {};
  const output = ts.transpileModule(read(name), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, jsxFactory: 'Vue.h' },
  }).outputText;
  vm.compileFunction(output, ['exports', 'require', 'Vue'])(exports, dependency => {
    if (dependency in imports) return imports[dependency];
    if (dependency.endsWith('.scss')) return {};
    throw new Error(`Unexpected isolated component dependency: ${dependency}`);
  }, Vue);
  return exports;
};
const { Namespace } = load('packages/core/src/utils/namespace/namespace.ts');
const { ValueOP } = load('packages/runtime/src/constant/value-op.ts');
const namespace = name => new Namespace(name);
const field = { nodeType: 'FIELD', field: 'name', valueOP: 'EQ',
  value: '客户 😀 e\u0301 "quote" \\ slash\nsecond line' };
const nodes = () => [{ nodeType: 'GROUP', logicType: 'AND', children: [
  structuredClone(field),
  { nodeType: 'GROUP', logicType: 'OR', children: [
    { nodeType: 'FIELD', field: 'name', valueOP: 'LIKE', value: 'nested', disabled: true },
    { nodeType: 'FIELD', field: 'name', valueOP: 'EQ', value: 'private', hidden: true },
  ] },
  { nodeType: 'ITEMS', field: 'children', valueOP: 'EXISTS', children: [structuredClone(field)] },
  { nodeType: 'ITEMS', field: 'children', valueOP: 'NOTEXISTS', children: [structuredClone(field)] },
] }];
const previousIbiz = globalThis.ibiz;
const previousWindow = globalThis.window;
afterEach(() => {
  if (previousIbiz === undefined) delete globalThis.ibiz;
  else globalThis.ibiz = previousIbiz;
  if (previousWindow === undefined) delete globalThis.window;
  else globalThis.window = previousWindow;
});
const vnodeList = value => Array.isArray(value) ? value.flatMap(vnodeList)
  : value && typeof value === 'object'
    ? [value, ...vnodeList(typeof value.children?.default === 'function'
      ? value.children.default() : value.children)] : [];
const text = value => Array.isArray(value) ? value.map(text).join('')
  : value && typeof value === 'object' ? text(value.children)
    : typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const deferred = () => {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { resolve, promise };
};

function searchHarness(width = 393) {
  const document = new Window({ width, height: 852 });
  globalThis.window = document;
  const controllers = [];
  const state = { filterNodes: nodes(), filterMode: 'default', customCond: '',
    advancedQuickSearch: false };
  const c = { context: { product: 'native-scope' }, params: { native: true },
    model: { controlType: 'SEARCHBAR', codeName: 'native-search', enableQuickSearch: true },
    view: { modal: { routeDepth: 2 }, model: { codeName: 'native-view' } },
    state, filterControllers: controllers, schemaEntityMap: new Map(), enableFilter: true,
    evt: { on: mock.fn(), emit: mock.fn() }, setStorageKeyFn: mock.fn(),
    onSearch: mock.fn(), resetFilter: mock.fn(), handleSave: mock.fn(),
  };
  const popovers = [];
  globalThis.ibiz = { i18n: { t: key => key }, overlay: {
    createPopover(render, context, options) {
      const dismissal = deferred();
      const popover = { render, context, options, present: mock.fn(),
        dismiss: mock.fn(() => dismissal.resolve()),
        onWillDismiss: () => dismissal.promise };
      popovers.push(popover);
      return popover;
    },
  } };
  const { SearchBarControl } = load(`${component}src/control/search-bar/search-bar.tsx`, {
    vue: { ...Vue, onUnmounted: () => {} },
    '@ibiz-template/vue3-util': { useControlController: () => c,
      useNamespace: namespace, useLocalCacheKey: () => () => 'native-key' },
    '@ibiz-template/runtime': {},
    '@ibiz-template/core': { showTitle: value => value },
    '@floating-ui/dom': floating,
  });
  const setup = SearchBarControl.setup();
  const target = document.document.createElement('button');
  setup.filterButtonRef.value = { $el: target };
  const instance = Vue.proxyRefs(setup);
  return { c, setup, popovers, document, target,
    render: () => SearchBarControl.render.call(instance) };
}

function treeHarness({ filterNodes = nodes(), mode = 'default', customCond = '', language = 'en' } = {}) {
  globalThis.ibiz = { i18n: { t: key => ({
    'app.search': language === 'en' ? 'Search' : '搜索',
    'app.reset': language === 'en' ? 'Reset' : '重置',
  }[key] || key) }, log: { error: mock.fn() } };
  const basic = { key: 'name', fieldName: 'name', label: 'Name',
    model: { editor: {} }, editorProvider: { formEditor: 'native-editor' },
    editor: { model: { id: 'native-name-editor' } }, calcEditorProps: node =>
      ({ value: node.value, data: { native: true } }), onEditorChange: mock.fn() };
  const itemController = { key: 'children', fieldName: 'children', label: 'Children',
    valueOP: 'EXISTS', type: 'ITEMS', model: { editor: {} }, allFields: [
      { name: 'name', fieldName: 'name', label: 'Name', valueOPs: ['EQ', 'LIKE'] },
    ], getSubFilterController: () => basic };
  const props = Vue.reactive({ filterNodes, parent: 'search-bar', filterMode: mode, customCond,
    filterControllers: [basic, itemController, { ...itemController, valueOP: 'NOTEXISTS' }],
    schemaEntityMap: new Map(),
    context: { product: 'native-scope' }, params: { native: true } });
  const { FilterTreeControl } = load(`${component}src/control/search-bar/filter-tree/filter-tree.tsx`, {
    vue: { ...Vue, resolveComponent: name => name },
    '@ibiz-template/runtime': { ValueOP },
    '@ibiz-template/vue3-util': { useNamespace: namespace },
    'qx-util': { clearAll: value => Object.keys(value).forEach(key => { delete value[key]; }) },
  });
  const emit = mock.fn();
  const setup = FilterTreeControl.setup(props, { emit });
  const context = Vue.proxyRefs(setup);
  return { props, setup, emit, basic,
    render: () => FilterTreeControl.render.call(context) };
}

test('the native search component bounds only its filter overlay through existing options', async () => {
  const context = searchHarness();
  try {
    const filter = vnodeList(context.render()).find(node => node.props?.class ===
      'ibiz-control-searchbar-filter');
    filter.props.onClick();
    assert.equal(context.popovers.length, 1);
    const popup = context.popovers[0];
    assert.equal(popup.options.width, 'var(--ibiz-searchbar-filter-popover-width, max-content)');
    assert.equal(popup.options.modalClass, 'ibiz-control-searchbar-filter-popover');
    assert.equal(popup.options.placement, 'bottom-end');
    assert.equal(popup.options.autoClose, true);
    assert.equal(popup.options.noArrow, true);
    const middleware = popup.options.options.middleware;
    assert.deepEqual(middleware.map(value => value.name), ['offset', 'flip', 'shift']);
    assert.equal(middleware[1].options.padding, 12);
    assert.equal(middleware[2].options.padding, 12);
    assert.equal(middleware[2].options.crossAxis, true);
    assert.equal(popup.present.mock.calls[0].arguments[0], context.target);
    assert.equal(popup.context, undefined);
    assert.equal(context.c.onSearch.mock.callCount(), 0);
    context.setup.triggerFilter();
    assert.equal(popup.dismiss.mock.callCount(), 1);
    await Promise.resolve();
    context.setup.triggerFilter();
    assert.equal(context.popovers.length, 2);
    context.popovers[1].dismiss();
  } finally { context.document.close(); }
});

test('desktop native placement and arrow remain unchanged while fresh opens reevaluate the breakpoint', () => {
  const context = searchHarness(1024);
  try {
    context.setup.triggerFilter();
    const options = context.popovers[0].options;
    assert.equal(options.placement, 'bottom-end');
    assert.equal(options.autoClose, true);
    assert.equal(options.noArrow, undefined);
    assert.equal(options.options, undefined);
    assert.equal(options.width, 'var(--ibiz-searchbar-filter-popover-width, max-content)');
    context.popovers[0].dismiss();
  } finally { context.document.close(); }
});

test('actual mobile Floating UI middleware keeps the bounded popup inside the viewport margin', async () => {
  const context = searchHarness();
  try {
    context.setup.triggerFilter();
    const options = context.popovers[0].options;
    for (const reference of [
      { x: 329, y: 42, width: 44, height: 44 },
      { x: 12, y: 800, width: 44, height: 44 },
    ]) {
      const dimensions = { width: 369, height: 400 };
      const position = await floating.computePosition({}, {}, {
        placement: options.placement,
        middleware: options.options.middleware,
        platform: {
          getElementRects: () => ({ reference, floating: { x: 0, y: 0, ...dimensions } }),
          getClippingRect: () => ({ x: 0, y: 0, width: 393, height: 852 }),
          getDimensions: () => dimensions,
          getOffsetParent: () => undefined,
          isElement: () => false,
          isRTL: () => false,
        },
      });
      assert.ok(position.x >= 12 && position.x + dimensions.width <= 381);
      assert.ok(position.y >= 12 && position.y + dimensions.height <= 840);
    }
    context.popovers[0].dismiss();
  } finally { context.document.close(); }
});

test('real overlay string-width and modalClass APIs consume the search component options', () => {
  const context = searchHarness();
  try {
    context.setup.triggerFilter();
    const options = context.popovers[0].options;
    const source = read(`${component}src/util/app-popover/app-popover-component.tsx`);
    const tree = ts.createSourceFile('popover.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const declaration = tree.statements.find(node => ts.isVariableStatement(node) &&
      node.declarationList.declarations.some(value => value.name.getText(tree) === 'AppPopoverComponent'));
    const code = `${declaration.getText(tree)};\nexports.component = AppPopoverComponent;`;
    const exports = {};
    const output = ts.transpileModule(code, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, jsxFactory: 'Vue.h',
    } }).outputText;
    vm.compileFunction(output, ['exports', 'Vue', 'defineComponent', 'ref', 'reactive',
      'onUnmounted', 'useNamespace', 'useUIStore', 'isNumber', 'calcOpenModeStyle', 'Modal', 'ViewMode'])(
      exports, Vue, Vue.defineComponent, Vue.ref, Vue.reactive, () => {}, namespace,
      () => ({ zIndex: { increment: () => 1, decrement: () => {} } }),
      value => typeof value === 'number', () => { throw new Error('String width must stay native'); },
      class {}, { POPOVER: 'POPOVER' });
    const setup = exports.component.setup({ opts: options }, { emit: mock.fn() });
    assert.equal(setup.customStyle.width, options.width);
    const vnode = exports.component.render.call(Vue.proxyRefs({
      ...setup, opts: options, $slots: { default: () => [] },
    }));
    assert.equal(vnode.children[0].props.class.includes(options.modalClass), true);
    context.popovers[0].dismiss();
  } finally { context.document.close(); }
});

test('native confirm, custom PQL changes and reset callbacks keep scope, data and event behavior', () => {
  const context = searchHarness();
  try {
    const original = JSON.stringify(context.c.state.filterNodes);
    context.setup.triggerFilter();
    const popup = context.popovers[0];
    const filter = popup.render();
    assert.equal(filter.props.filterNodes, context.c.state.filterNodes);
    assert.equal(filter.props.filterControllers, context.c.filterControllers);
    assert.equal(filter.props.context, context.c.context);
    assert.equal(filter.props.params, context.c.params);
    filter.props.onCustomCondChange('name = "客户 😀"\\path\nnext');
    assert.equal(context.c.state.customCond, 'name = "客户 😀"\\path\nnext');
    filter.props.onConfirm('pql', 'name = "客户 😀"\\path\nnext');
    assert.equal(context.c.state.filterMode, 'pql');
    assert.equal(context.c.onSearch.mock.callCount(), 1);
    assert.equal(popup.dismiss.mock.callCount(), 1);
    assert.equal(JSON.stringify(context.c.state.filterNodes), original);
    filter.props.onCancel();
    assert.equal(context.c.resetFilter.mock.callCount(), 1);
    assert.equal(context.c.state.customCond, '');
    assert.equal(context.c.onSearch.mock.callCount(), 1);
    assert.equal(popup.dismiss.mock.callCount(), 1);
  } finally { context.document.close(); }
});

test('actual nested AND/OR/exists tree renders without exposing hidden fields or changing serialization', () => {
  const context = treeHarness();
  const original = JSON.stringify(context.props.filterNodes);
  const vnode = context.render();
  const list = vnodeList(vnode);
  assert.ok(text(vnode).includes('AND'));
  assert.ok(text(vnode).includes('OR'));
  assert.ok(list.filter(node => node.props?.class === 'ibiz-filter-tree-group--items').length >= 2);
  assert.ok(list.some(node => node.props?.disabled === true));
  assert.equal(list.filter(node => node.props?.value === 'private').length, 0);
  assert.equal(JSON.stringify(context.props.filterNodes), original);
  const { recursiveIterate } = load('packages/core/src/utils/recursive/find-recursive-child.ts', {
    ramda: require('ramda'),
  });
  const serializer = load('packages/runtime/src/controller/control/search-bar/interface-util.ts', {
    '@ibiz-template/core': { recursiveIterate }, ramda: require('ramda'),
    './search-bar-filter.controller': { ExcludeOPs: ['ISNULL', 'ISNOTNULL', 'EXISTS', 'NOTEXISTS'] },
  });
  const serialized = serializer.filterNode2SearchCondEx(context.props.filterNodes[0]);
  assert.equal(serialized.condop, 'AND');
  assert.equal(serialized.searchconds[1].condop, 'OR');
  assert.equal(serialized.searchconds[2].condop, 'EXISTS');
  assert.equal(serialized.searchconds[3].condop, 'NOTEXISTS');
  assert.equal(serialized.searchconds[0].value, field.value);
  assert.deepEqual(serializer.filterNode2SearchCondEx(
    serializer.SearchCondEx2filterNode(serialized)), serialized);
  const pql = { nodeType: 'CUSTOM', customType: 'PQL',
    customCond: 'name = "客户 😀 e\u0301" AND path = "\\\\value"\nnext' };
  assert.deepEqual(serializer.filterNode2SearchCondEx(pql), {
    condtype: 'CUSTOM', customtype: 'PQL', customcond: pql.customCond,
  });
  assert.deepEqual(serializer.SearchCondEx2filterNode(
    serializer.filterNode2SearchCondEx(pql)), pql);
  assert.equal(JSON.stringify(context.props.filterNodes), original);
});

test('native filter availability and quick-search callbacks remain permission and model driven', () => {
  const context = searchHarness();
  try {
    context.c.enableFilter = false;
    assert.equal(vnodeList(context.render()).some(node =>
      node.props?.class === 'ibiz-control-searchbar-filter'), false);
    context.c.enableFilter = true;
    context.c.model.enableQuickSearch = false;
    assert.equal(vnodeList(context.render()).some(node => node.type === 'el-input'), false);
    context.setup.onClear();
    assert.equal(context.c.onSearch.mock.callCount(), 0);
    context.setup.onKeydown({ code: 'Escape' });
    assert.equal(context.c.onSearch.mock.callCount(), 0);
    context.setup.onKeydown({ code: 'Enter' });
    assert.equal(context.c.onSearch.mock.callCount(), 1);
    context.setup.onClear();
    assert.equal(context.c.onSearch.mock.callCount(), 2);
    context.setup.onClear();
    assert.equal(context.c.onSearch.mock.callCount(), 2);
  } finally { context.document.close(); }
});

test('PQL verification, localized footer and reset emits keep native component behavior', () => {
  for (const language of ['en', 'zh-CN']) {
    const context = treeHarness({ mode: 'pql', customCond: 'name = "客户 😀"', language });
    const list = vnodeList(context.render());
    const pql = list.find(node => node.type === 'iBizPqlEditor');
    assert.equal(pql.props.value, 'name = "客户 😀"');
    pql.props.onChange('name = "e\u0301 \\\\ value"\nAND active = true');
    context.setup.pqlEditor.value = { verify: () => false };
    context.setup.onConfirm();
    assert.equal(context.emit.mock.calls.filter(call => call.arguments[0] === 'confirm').length, 0);
    context.setup.pqlEditor.value = { verify: () => true };
    context.setup.onConfirm();
    assert.deepEqual(context.emit.mock.calls.at(-1).arguments,
      ['confirm', 'pql', 'name = "e\u0301 \\\\ value"\nAND active = true']);
    const footer = vnodeList(context.render()).find(node =>
      node.props?.class === 'ibiz-filter-tree-footer');
    assert.equal(text(footer), language === 'en' ? 'SearchReset' : '搜索重置');
    footer.children[1].props.onClick();
    assert.deepEqual(context.emit.mock.calls.at(-1).arguments, ['cancel']);
  }
});

const nativeStyles = [
  'packages/theme/style/global.scss',
  `${component}src/util/app-popover/app-popover-component.scss`,
  `${component}src/control/search-bar/filter-tree/filter-tree.scss`,
].map(name => `@import "${name}";`).join('\n');
const cssTree = postcss.parse(sass.compileString(nativeStyles, {
  loadPaths: [fileURLToPath(root)], logger: sass.Logger.silent,
}).css);
// Normalize selector whitespace for Happy DOM's limited multiline-selector parser.
cssTree.walkRules(rule => {
  rule.selector = selectorParser().processSync(rule.selector, { lossless: false });
});
const css = cssTree.toString();

function styleFixture(width, scoped = true) {
  const window = new Window({ width, height: 852 });
  const context = treeHarness();
  const node = (tag, className) => {
    const element = window.document.createElement(tag);
    element.className = className || '';
    return element;
  };
  const render = value => {
    if (Array.isArray(value)) return value.flatMap(render);
    if (value === null || value === undefined || value === false) return [];
    if (typeof value !== 'object') return [window.document.createTextNode(String(value))];
    if (typeof value.type !== 'string') return [];
    const tag = value.type === 'el-button' ? 'button'
      : value.type === 'el-select' || value.type === 'iBizFilterModeSelect' ? 'select' : 'div';
    const element = node(tag, value.props?.class);
    if (value.type === 'el-button') element.classList.add('el-button');
    if (value.props?.disabled) element.disabled = true;
    element.append(...render(value.children));
    return [element];
  };
  const style = node('style');
  style.textContent = css;
  window.document.head.append(style);
  // Happy DOM 13 drops var() widths through CSSStyleDeclaration setters.
  window.document.body.innerHTML = `<div
    class="ibiz-popover is-show ${scoped ? 'ibiz-control-searchbar-filter-popover' : ''}"
    style="width:var(--ibiz-searchbar-filter-popover-width, max-content)"></div>`;
  const popup = window.document.body.firstElementChild;
  popup.append(...render(context.render()));
  // The PQL mode occupies the same native group editor class as this alternative.
  const editor = node('div', 'ibiz-filter-tree-group__editor');
  popup.querySelector('.ibiz-filter-tree-group').append(editor);
  return { window, popup, style: selector =>
    window.getComputedStyle(selector ? popup.querySelector(selector) : popup) };
}

test('393px native CSS cascade bounds popup and wraps nested controls while keeping footer reachable', () => {
  const context = styleFixture(393);
  try {
    assert.equal(context.style().width, 'calc(393px - 24px)');
    assert.equal(context.style().maxWidth, 'calc(393px - 24px)');
    assert.equal(context.style().overflowY, 'auto');
    assert.equal(context.style().maxHeight, 'calc(852px - 24px)');
    for (const selector of ['.ibiz-filter-tree', '.ibiz-filter-tree-group',
      '.ibiz-filter-tree-group--items', '.ibiz-filter-tree-item',
      '.ibiz-filter-tree__field-select', '.ibiz-filter-tree__mode-select',
      '.ibiz-filter-tree__editor', '.ibiz-filter-tree-group__editor']) {
      assert.equal(context.style(selector).width, '100%', selector);
      assert.equal(context.style(selector).maxWidth, '100%', selector);
      assert.notEqual(context.style(selector).display, 'none');
    }
    assert.equal(context.style('.ibiz-filter-tree-item').flexWrap, 'wrap');
    assert.equal(context.style('.ibiz-filter-tree-group__actions').flexWrap, 'wrap');
    assert.equal(context.style('.ibiz-filter-tree-group__list-item-right').position, 'static');
    const footer = context.style('.ibiz-filter-tree-footer');
    assert.equal(footer.position, 'sticky');
    assert.equal(footer.bottom, '0px');
    assert.equal(footer.display, 'flex');
    assert.equal(footer.flexWrap, 'wrap');
    assert.equal(context.style('.ibiz-filter-tree-footer button').minHeight, '44px');
  } finally { context.window.close(); }
});

test('desktop and unscoped mobile filter editors retain their original widths and footer rules', () => {
  for (const [width, scoped] of [[1024, true], [393, false]]) {
    const context = styleFixture(width, scoped);
    try {
      assert.equal(context.style().width, 'max-content');
      assert.equal(context.style('.ibiz-filter-tree-item').width, '574px');
      assert.equal(context.style('.ibiz-filter-tree-group__editor').width, '600px');
      assert.equal(context.style('.ibiz-filter-tree__field-select').width, '185px');
      assert.equal(context.style('.ibiz-filter-tree__editor').width, '180px');
      assert.notEqual(context.style('.ibiz-filter-tree-footer').position, 'sticky');
    } finally { context.window.close(); }
  }
});

test('mobile style declarations remain filter-popup scoped and do not hide any feature', () => {
  const rules = [];
  cssTree.walkAtRules('media', media => media.walkRules(rule => rules.push(rule)));
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    for (const selector of selectorParser().astSync(rule.selector).nodes) {
      assert.match(selector.toString(), /^\.ibiz-control-searchbar-filter-popover(?:\s|$)/);
    }
    for (const declaration of rule.nodes.filter(value => value.type === 'decl')) {
      assert.equal(Boolean(declaration.important), false);
      assert.notEqual(`${declaration.prop}:${declaration.value}`, 'display:none');
      assert.notEqual(`${declaration.prop}:${declaration.value}`, 'visibility:hidden');
    }
  }
});
