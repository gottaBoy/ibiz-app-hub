import { computed, defineComponent, PropType } from 'vue';
import { useNamespace } from '@ibiz-template/vue3-util';
import { isNil } from 'ramda';
import './pagination.scss';
import { showTitle } from '@ibiz-template/core';
import { getPaginationRange } from './pagination-range';

export const IBizPagination = defineComponent({
  name: 'IBizPagination',
  props: {
    total: {
      type: Number,
      required: true,
    },
    curPage: {
      type: Number,
      required: true,
    },
    size: {
      type: Number,
      required: true,
    },
    totalPages: {
      type: Number || undefined,
      required: false,
    },
    popperClass: {
      type: String,
      required: false,
    },
    mode: {
      type: String as PropType<'default' | 'simple'>,
      default: 'default',
    },
  },
  emits: ['change', 'pageSizeChange', 'pageRefresh'],
  setup(props, { emit }) {
    const ns = useNamespace('pagination');

    const range = computed(() =>
      getPaginationRange(props.total, props.curPage, props.size),
    );

    const onPageChange = (page: number): void => {
      emit('change', page);
    };
    const onPageSizeChange = (size: number): void => {
      emit('pageSizeChange', size);
    };
    const pageRefresh = (): void => {
      emit('pageRefresh');
    };
    const inputChange = (event: MouseEvent): void => {
      // 阻止change冒泡
      event.stopPropagation?.();
    };

    const calcTotalPages = computed(() => {
      return Math.ceil(props.total / props.size);
    });

    return {
      ns,
      range,
      onPageChange,
      onPageSizeChange,
      pageRefresh,
      inputChange,
      calcTotalPages,
    };
  },
  render() {
    if (this.mode === 'simple') {
      return (
        <div class={this.ns.b()}>
          <el-pagination
            class={this.ns.b('simple')}
            page-size={this.size}
            layout='slot, prev, pager, next'
            background
            total={this.total}
            page-count={
              !isNil(this.totalPages) && this.calcTotalPages === this.totalPages
                ? this.calcTotalPages
                : this.totalPages
            }
            current-page={this.curPage}
            {...{
              'onUpdate:currentPage': this.onPageChange,
              'onUpdate:pageSize': this.onPageSizeChange,
              onChange: this.inputChange,
            }}
          >
            <span>
              {ibiz.i18n.t('component.pagination.count', {
                total: this.range.total,
              })}
            </span>
          </el-pagination>
        </div>
      );
    }
    return (
      <div class={this.ns.b()}>
        <el-pagination
          layout='slot, prev, pager, next, sizes, jumper'
          background
          total={this.total}
          page-count={
            !isNil(this.totalPages) && this.calcTotalPages === this.totalPages
              ? this.calcTotalPages
              : this.totalPages
          }
          current-page={this.curPage}
          page-size={this.size}
          popper-class={this.popperClass}
          page-sizes={[10, 20, 30, 40, 50, 60, 70, 80, 90, 100]}
          {...{
            'onUpdate:currentPage': this.onPageChange,
            'onUpdate:pageSize': this.onPageSizeChange,
            onChange: this.inputChange,
          }}
        >
          <span class={this.ns.b('btn')}>
            <el-button
              title={showTitle(ibiz.i18n.t('app.refresh'))}
              onClick={this.pageRefresh}
            >
              <ion-icon name='refresh-outline'></ion-icon>
            </el-button>
          </span>
          <span>
            {ibiz.i18n.t(
              isNil(this.totalPages) || this.calcTotalPages === this.totalPages
                ? 'component.pagination.range'
                : 'component.pagination.count',
              this.range,
            )}
          </span>
        </el-pagination>
      </div>
    );
  },
});
