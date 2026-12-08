/**
 * An instanced mesh's groups (the edge's arcs, the field props' and the grass's cells), culled by the camera's view: the
 * instances of the groups in view packed to the front and drawn as one (`count`), written again only when the
 * set in view changes. The shadow passes draw the same (the shadow lights' cones reach about as far as the
 * camera sees, so culling each pass to its own light saved nothing).
 */
export class EdgeArcs {
    /**
     * @param {import('three').InstancedMesh} inst
     * @param {{start: number, count: number, sphere: import('three').Sphere}[]} arcs its groups, in instance order
     */
    constructor(inst, arcs) {
        this.inst = inst;
        this.arcs = arcs;
        this.matrices = inst.instanceMatrix.array.slice();
        this.colors = inst.instanceColor ? inst.instanceColor.array.slice() : null;
        this.shown = '';
        this.n = inst.count; // the instances in view
    }

    cull(frustum) {
        let key = '';
        for (const a of this.arcs) key += frustum.intersectsSphere(a.sphere) ? '1' : '0';
        if (key === this.shown) return;
        this.shown = key;
        const im = this.inst.instanceMatrix, ic = this.inst.instanceColor;
        let n = 0;
        this.arcs.forEach((a, i) => {
            if (key[i] !== '1') return;
            im.array.set(this.matrices.subarray(a.start * 16, (a.start + a.count) * 16), n * 16);
            if (ic) ic.array.set(this.colors.subarray(a.start * 3, (a.start + a.count) * 3), n * 3);
            n += a.count;
        });
        this.inst.count = this.n = n;
        this.inst.visible = n > 0; // an empty instanced mesh still costs a draw
        im.needsUpdate = true;
        if (ic) ic.needsUpdate = true;
    }
}
