const test = require("node:test");
const assert = require("node:assert");

test("akor hücreleri: ölçü 1-4 akora bölünür, boş hücre öncekini sürdürür", async () => {
    const { barCells, barToCells, cellsToBar } = await import("../src/js/midiGenerate.js");
    assert.deepStrictEqual(barToCells("C", 4), ["C", "", "", ""]);
    assert.deepStrictEqual(barToCells("C G", 4), ["C", "", "G", ""]);
    assert.strictEqual(cellsToBar(["C", "", "", ""], "Am"), "C");
    assert.strictEqual(cellsToBar(["", "G"], "Am"), "Am G");
    assert.strictEqual(cellsToBar(["", "", ""], "Am"), "");
    for (const bar of ["C", "C G", "C G Am", "C G Am F"]) {
        assert.strictEqual(cellsToBar(barToCells(bar, barCells(bar)), "C"), bar);
        assert.strictEqual(cellsToBar(barToCells(bar, 4), "C"), bar);
    }
});
