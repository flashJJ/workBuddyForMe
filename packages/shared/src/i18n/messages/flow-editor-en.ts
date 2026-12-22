/** flowEditor namespace: flow canvas editor (en; endpoint subgroup split into flow-editor-endpoint) */
import { enFlowEditorEndpoint } from './flow-editor-endpoint';
import { enFlowEditorSchedule } from './flow-editor-schedule-en';
import { enFlowEditorTrigger } from './flow-editor-trigger-en';
import { enFlowEditorForm } from './flow-editor-form';

export const enFlowEditor = {
  editor: {
    loading: 'Loading workflow...',
    missing: 'Workflow not found or failed to load.',
    savedNewVersion: 'Saved as a new version',
    saveFailed: 'Save failed. Check the graph structure.',
    validatePassed: 'Validation passed',
    validateFailed: 'Validation failed',
    published: 'Published. It can now be called as a tool in chat.',
    publishFailed: 'Publish failed',
    runStartFailed: 'Failed to start the run',
  },
  versions: {
    button: 'Versions',
    title: 'Version history',
    description:
      'The production version is used by runs, endpoints and MCP calls. Saving edits only changes the current draft.',
    current: 'Current',
    production: 'Production',
    setProduction: 'Set as production',
    setProductionTitle: 'Set production version',
    setProductionConfirm:
      'Set v{version} as the production version? Runs, endpoints and MCP calls switch immediately; the current draft stays unchanged.',
    setProductionButton: 'Set as production',
    setProductionDone: 'v{version} is now the production version',
    setProductionFailed: 'Failed to set the production version',
    loadFailed: 'Failed to load versions',
    empty: 'No saved versions yet',
    createdAt: 'Created {date}',
    compare: 'Compare',
    compareFrom: 'Base version',
    compareTo: 'Target version',
    compareButton: 'Compare',
    compareLoading: 'Comparing…',
    compareFailed: 'Version comparison failed',
    compareEmpty: 'No differences',
    compareSummary:
      'Nodes +{added} / −{removed} / type {typeChanged} / config {configChanged}; edges +{edgesAdded} / −{edgesRemoved}',
    diffNodesAdded: 'Added nodes',
    diffNodesRemoved: 'Removed nodes',
    diffNodesTypeChanged: 'Type changes',
    diffNodesConfigChanged: 'Config changes',
    diffEdgesAdded: 'Added edges',
    diffEdgesRemoved: 'Removed edges',
  },
  toolbar: {
    status: {
      draft: 'Draft',
      published: 'Published',
      disabled: 'Disabled',
    },
    backToList: 'Back to list',
    unsaved: 'Unsaved',
    revalidate: 'Re-validate',
    validatePassed: 'Validation passed',
    problemCount: '{count} issues',
    validate: 'Validate',
    save: 'Save',
    publishTitleDirty: 'Save your changes first',
    publishTitleNew: 'Save the flowchart first',
    publishTitle: 'Publish as a chat-callable tool',
    publish: 'Publish',
    servingTitle: 'Manage local API / MCP exposure',
    servingTitleLocked: 'Available after publishing',
    serving: 'Local serving',
    run: 'Test run',
    noProduction: 'No production version set; runs use the current version v{current}',
    productionCurrent: 'Production version v{version}',
    productionDraft: 'Production v{production}; current draft v{current}',
  },
  palette: {
    title: 'Nodes',
    dragHint: 'Drag onto the canvas, or click to add',
    tip: 'Tip: drag from the dot on the right side of a node to connect; condition nodes branch into “yes” and “no” paths.',
  },
  node: {
    branch: {
      yes: 'Yes',
      no: 'No',
    },
    status: {
      running: 'Running',
      succeeded: 'Succeeded',
      failed: 'Failed',
      skipped: 'Skipped',
      waitingHuman: 'Waiting',
    },
    start: {
      label: 'Start',
      description: 'Declare flow inputs',
    },
    llm: {
      label: 'LLM',
      description: 'Generate complete text in one shot',
      outputs: {
        text: 'Generated text',
        tokens: 'Token usage',
      },
    },
    knowledgeSearch: {
      label: 'Knowledge search',
      description: 'Semantic search in knowledge bases',
      outputs: {
        context: 'Assembled reference text',
        chunks: 'Matched chunk array',
      },
    },
    tool: {
      label: 'Tool',
      description: 'Call built-in / MCP / flow tools',
      outputs: {
        output: 'Execution result text',
        ok: 'Success flag',
        summary: 'Result summary',
      },
    },
    condition: {
      label: 'Condition',
      description: 'Declarative rules, deterministic branching',
      outputs: {
        result: 'true / false',
      },
    },
    human: {
      label: 'Human approval',
      description: 'Pause and wait for human review',
      outputs: {
        approved: 'Approval flag',
        values: 'Submitted form values',
      },
    },
    agent: {
      label: 'Multi-agent collaboration',
      description: 'Planner/Executor/Reviewer split work to reach the goal',
      outputs: {
        summary: 'Collaboration summary',
        status: 'Terminal status (done/failed/cancelled, etc.)',
        rounds: 'Collaboration rounds',
        evidence: 'Evidence list (document name/ordinal)',
        unfinished: 'Unfinished items',
      },
    },
    end: {
      label: 'End',
      description: 'Map the final flow output',
      outputs: {
        output: 'Final result',
      },
    },
  },
  summary: {
    inputsCount: '{count} inputs',
    noInputs: 'No inputs',
    noPrompt: 'No prompt configured',
    noQuery: 'No query configured',
    noTool: 'No tool selected',
    matchAny: 'Any',
    matchAll: 'All',
    rulesCount: '{count} rules',
    noReviewPrompt: 'No review instructions configured',
    noOutput: 'No output mapping',
    noGoal: 'No collaboration goal configured',
  },
  ref: {
    param: 'Input {name}',
    insertVariable: '+ Insert variable',
    noVariables: 'No referenceable variables',
    jsonNotObject: 'Args must be a JSON object',
    jsonInvalid: 'Invalid JSON',
  },
  ...enFlowEditorForm,
  run: {
    title: 'Test run',
    description: 'Fill in the inputs declared by the start node; the flow runs from the start node.',
    noFields: 'This flow declares no inputs and can run directly.',
    required: 'Required',
    cancel: 'Cancel',
    start: 'Start run',
  },
  diagnostics: {
    title: 'Validation issues ({count})',
    close: 'Close',
  },
  endpoint: enFlowEditorEndpoint,
  schedule: enFlowEditorSchedule,
  trigger: enFlowEditorTrigger,
};
