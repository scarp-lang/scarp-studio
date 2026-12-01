import { describe, expect, it } from 'vitest';
import {
  architectureBoundaryZoneForModule,
  deriveArchitectureBoundaryZones,
  type ArchitectureBoundaryZone,
} from './workspaceArchitectureBoundaries';
import { architectureFixture } from '../test/workspaceArchitectureGovernanceFixtures';

const module = architectureFixture({ modules: 1 }).modules[0];
const zone = (id: string, ...prefixes: string[]): ArchitectureBoundaryZone =>
  ({ id, label: id, prefixes });

describe('architecture zone assignment', () => {
  it('recognizes directly listed root sources', () => {
    const root = { ...module, listedName: 'main.srp' };
    const architecture = { ...architectureFixture({ modules: 1 }), modules: [root] };
    const zones = deriveArchitectureBoundaryZones(architecture);
    expect(architectureBoundaryZoneForModule(root, zones)?.label).toBe('Root sources');
  });

  it('does not use root-zone matching as a wildcard for descendants', () => {
    const child = { ...module, listedName: 'src/main.srp' };
    expect(architectureBoundaryZoneForModule(child, [zone('root', '.')])).toBeNull();
  });

  it('does not invent the root from an unlisted absolute path', () => {
    const unknown = { ...module, listedName: null, path: 'C:/unknown/main.srp' };
    expect(architectureBoundaryZoneForModule(unknown, [zone('root', '.')])).toBeNull();
  });

  it('preserves policy order for equally specific prefixes', () => {
    const zones = [zone('first', 'src'), zone('second', 'SRC/')];
    const source = { ...module, listedName: 'src/main.srp' };
    expect(architectureBoundaryZoneForModule(source, zones)?.id).toBe('first');
    expect(architectureBoundaryZoneForModule(source, [...zones].reverse())?.id).toBe('second');
  });

  it('prefers the most specific genuine ancestor', () => {
    const source = { ...module, listedName: 'SRC\\UTIL\\main.srp' };
    const zones = [zone('deep', 'src/util'), zone('shallow', 'src')];
    expect(architectureBoundaryZoneForModule(source, zones)?.id).toBe('deep');
    expect(architectureBoundaryZoneForModule(source, [...zones].reverse())?.id).toBe('deep');
  });

  it('rejects prefixes that only match the middle of a segment', () => {
    const source = { ...module, listedName: 'src2/main.srp' };
    expect(architectureBoundaryZoneForModule(source, [zone('src', 'src')])).toBeNull();
  });
});
