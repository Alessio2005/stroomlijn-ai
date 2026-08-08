import type { NodeType } from './types.js';

/**
 * De catalogus van nodetypes.
 *
 * Wat hier niet in staat, kan een workflow niet doen. Dat is de kern van het
 * veiligheidsmodel: een klant stelt een graaf samen uit deze lijst, en de lijst
 * bepalen wij. Uitbreiden gebeurt door een `NodeType` toe te voegen, nooit door
 * een klant code te laten meesturen.
 */
export class NodeRegistry {
  private readonly types = new Map<string, NodeType>();

  constructor(types: readonly NodeType[] = []) {
    for (const type of types) this.register(type);
  }

  register(type: NodeType): this {
    if (this.types.has(type.type)) {
      throw new Error(`Nodetype "${type.type}" is al geregistreerd`);
    }
    this.types.set(type.type, type);
    return this;
  }

  get(type: string): NodeType | undefined {
    return this.types.get(type);
  }

  has(type: string): boolean {
    return this.types.has(type);
  }

  /** Voor de editor: alles wat een klant op het canvas mag zetten. */
  list(): readonly NodeType[] {
    return [...this.types.values()];
  }
}
