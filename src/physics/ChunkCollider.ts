import RAPIER from '@dimforge/rapier3d-compat';
import type { BuiltChunk } from '../map/build/chunk';
import type { Manifest } from '../map/format';
import { GROUND_GROUPS } from './PhysicsWorld';

/** Fixed colliders of one chunk: height field, plus walls and bridge decks. */
export class ChunkCollider {
  private body: RAPIER.RigidBody;

  constructor(private world: RAPIER.World, chunk: BuiltChunk, m: Manifest) {
    const size = m.chunkSize, cells = size / m.terrainCell, n = cells + 1, w = n + 2;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(chunk.cx * size, 0, chunk.cz * size));

    // Rapier wants column-major heights: rows run along z, columns along x.
    const h = new Float32Array(n * n);
    for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) h[c * n + r] = chunk.ledges.ground[(r + 1) * w + c + 1];
    world.createCollider(
      RAPIER.ColliderDesc.heightfield(cells, cells, h, { x: size, y: 1, z: size })
        .setTranslation(size / 2, 0, size / 2).setFriction(0.3).setCollisionGroups(GROUND_GROUPS), this.body);

    const { vertices, indices } = chunk.collider;
    if (indices.length)
      // Decks are in here too, so wheels may stand on it.
      world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.25).setRestitution(0.12)
        .setCollisionGroups(GROUND_GROUPS), this.body);
  }

  dispose(): void {
    this.world.removeRigidBody(this.body);
  }
}
