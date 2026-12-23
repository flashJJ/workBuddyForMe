/** 规则聚合：结构 findings + 几何护栏 findings + 验收点 findings；供 analyze-vrma-joints 使用。 */
import { makeFinding } from './finding.mjs';
import { buildStructureFindings, buildCoverageFindings } from './rules-structure.mjs';
import { buildGeometricFindings } from './rules-geometric.mjs';
import { buildExpectationFindings } from './rules-expectations.mjs';

export {
  makeFinding,
  buildStructureFindings,
  buildCoverageFindings,
  buildGeometricFindings,
  buildExpectationFindings,
};

export function evaluateFindings({ inspectReport, sampleResult, catalog, rig, expectations } = {}) {
  return [
    ...buildStructureFindings(inspectReport),
    ...buildCoverageFindings(sampleResult, rig),
    ...buildGeometricFindings({ samples: sampleResult?.samples ?? [], catalog }),
    ...buildExpectationFindings({ samples: sampleResult?.samples ?? [], expectations }),
  ];
}
