/** flowEditor 命名空间：流程画布编辑器（编辑器骨架/工具栏/节点面板/节点元数据/配置表单/试运行；endpoint 子域拆分至 flow-editor-endpoint） */
import { zhFlowEditorEndpoint } from './flow-editor-endpoint';
import { zhFlowEditorSchedule } from './flow-editor-schedule';
import { zhFlowEditorTrigger } from './flow-editor-trigger';
import { zhFlowEditorForm } from './flow-editor-form';

export const zhFlowEditor = {
  editor: {
    loading: '加载工作流...',
    missing: '工作流不存在或加载失败。',
    savedNewVersion: '已保存为新版本',
    saveFailed: '保存失败，请检查图结构',
    validatePassed: '校验通过',
    validateFailed: '校验失败',
    published: '已发布，现在可在对话中作为工具被调用',
    publishFailed: '发布失败',
    runStartFailed: '启动运行失败',
  },
  versions: {
    button: '版本历史',
    title: '版本历史',
    description:
      '生产版本用于运行、对外端点与 MCP 调用；保存编辑只改变当前草稿，不影响生产运行。',
    current: '当前',
    production: '生产',
    setProduction: '设为生产',
    setProductionTitle: '设为生产版本',
    setProductionConfirm:
      '把 v{version} 设为生产版本？运行、端点与 MCP 调用将立即使用该版本，当前草稿保持不变。',
    setProductionButton: '设为生产',
    setProductionDone: '已将 v{version} 设为生产版本',
    setProductionFailed: '设为生产失败',
    loadFailed: '版本列表加载失败',
    empty: '还没有保存过版本',
    createdAt: '创建于 {date}',
    compare: '对比',
    compareFrom: '基准版本',
    compareTo: '目标版本',
    compareButton: '开始对比',
    compareLoading: '对比中…',
    compareFailed: '版本对比失败',
    compareEmpty: '没有差异',
    compareSummary:
      '节点 +{added} / −{removed} / 类型 {typeChanged} / 配置 {configChanged}；连线 +{edgesAdded} / −{edgesRemoved}',
    diffNodesAdded: '新增节点',
    diffNodesRemoved: '删除节点',
    diffNodesTypeChanged: '类型变化',
    diffNodesConfigChanged: '配置变化',
    diffEdgesAdded: '新增连线',
    diffEdgesRemoved: '删除连线',
  },
  toolbar: {
    status: {
      draft: '草稿',
      published: '已发布',
      disabled: '已停用',
    },
    backToList: '返回列表',
    unsaved: '未保存',
    revalidate: '重新校验',
    validatePassed: '校验通过',
    problemCount: '{count} 个问题',
    validate: '校验',
    save: '保存',
    publishTitleDirty: '请先保存改动',
    publishTitleNew: '请先保存流程图',
    publishTitle: '发布为可被对话调用的工具',
    publish: '发布',
    servingTitle: '管理本地 API / MCP 对外暴露',
    servingTitleLocked: '发布后可开启对外服务',
    serving: '对外服务',
    run: '试运行',
    noProduction: '尚未设置生产版本，运行将使用当前版本 v{current}',
    productionCurrent: '生产版本 v{version}',
    productionDraft: '生产版本 v{production}；当前草稿 v{current}',
  },
  palette: {
    title: '节点',
    dragHint: '拖拽到画布，或点击添加',
    tip: '提示：从节点右侧圆点拖出连线；条件节点分出「是/否」两条分支。',
  },
  node: {
    branch: {
      yes: '是',
      no: '否',
    },
    status: {
      running: '运行中',
      succeeded: '成功',
      failed: '失败',
      skipped: '跳过',
      waitingHuman: '待处理',
    },
    start: {
      label: '开始',
      description: '声明流程入参',
    },
    llm: {
      label: '大模型',
      description: '一次性生成完整文本',
      outputs: {
        text: '生成文本',
        tokens: 'token 用量',
      },
    },
    knowledgeSearch: {
      label: '知识检索',
      description: '在知识库中语义检索',
      outputs: {
        context: '拼好的参考资料文本',
        chunks: '命中文块数组',
      },
    },
    tool: {
      label: '工具',
      description: '调用内置 / MCP / 流程工具',
      outputs: {
        output: '执行结果文本',
        ok: '是否成功',
        summary: '结果摘要',
      },
    },
    condition: {
      label: '条件分支',
      description: '声明式规则，确定性分流',
      outputs: {
        result: 'true / false',
      },
    },
    human: {
      label: '人工确认',
      description: '挂起等待人工审核',
      outputs: {
        approved: '是否通过',
        values: '回填表单值',
      },
    },
    agent: {
      label: '多智能体协作',
      description: 'Planner/Executor/Reviewer 分工达成目标',
      outputs: {
        summary: '协作结论摘要',
        status: '终态（done/failed/cancelled 等）',
        rounds: '协作轮次',
        evidence: '证据列表（含文档名/序号）',
        unfinished: '未完成项',
      },
    },
    end: {
      label: '结束',
      description: '映射流程最终输出',
      outputs: {
        output: '最终结果',
      },
    },
  },
  summary: {
    inputsCount: '{count} 个入参',
    noInputs: '无入参',
    noPrompt: '未配置提示词',
    noQuery: '未配置检索词',
    noTool: '未选择工具',
    matchAny: '任一',
    matchAll: '全部',
    rulesCount: '{count} 条规则',
    noReviewPrompt: '未配置审核说明',
    noOutput: '未映射输出',
    noGoal: '未配置协作目标',
  },
  ref: {
    param: '入参 {name}',
    insertVariable: '+ 插入变量',
    noVariables: '暂无可引用变量',
    jsonNotObject: '参数必须是 JSON 对象',
    jsonInvalid: 'JSON 格式错误',
  },
  ...zhFlowEditorForm,
  run: {
    title: '试运行',
    description: '填写开始节点声明的入参，流程将从开始节点执行。',
    noFields: '该流程没有声明入参，可直接运行。',
    required: '必填',
    cancel: '取消',
    start: '开始运行',
  },
  diagnostics: {
    title: '校验问题（{count}）',
    close: '关闭',
  },
  endpoint: zhFlowEditorEndpoint,
  schedule: zhFlowEditorSchedule,
  trigger: zhFlowEditorTrigger,
};
