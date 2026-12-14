const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "js", "channelGroups.js")).href);
const flat = keys => keys.map(key => ({ key }));
const show = l => l.map(it => (it.keys ? `[${it.keys.join(" ")}]` : it.key)).join(" ");

test("channels reorder, group by stacking, and leave groups", async () => {
    const m = await load();
    let l = flat(["a", "b", "c", "d"]);
    assert.equal(show(m.move(l, { key: "c" }, { key: "a" }, "before")), "c a b d");
    assert.equal(m.move(l, { key: "a" }, { key: "b" }, "before"), l);   // yer değişmiyor
    l = m.move(l, { key: "c" }, { key: "a" }, "into");
    assert.equal(show(l), "[a c] b d");
    l = m.move(l, { key: "d" }, { key: "a" }, "into");
    assert.equal(show(l), "[a d c] b");
    l = m.move(l, { key: "b" }, { key: "c" }, "before");                // kenara bırakılan gruba katılır
    assert.equal(show(l), "[a d b c]");
    l = m.move(l, { key: "d" }, { id: l[0].id }, "before");             // grup kenarı: dışarı
    assert.equal(show(l), "d [a b c]");
    assert.equal(show(m.leaveGroup(l, "a")), "d [b c] a");
    assert.equal(show(m.ungroup(l, l[1].id)), "d a b c");
});

test("groups move as a block, merge, and survive a round trip", async () => {
    const m = await load();
    let l = m.move(flat(["a", "b", "c", "d"]), { key: "b" }, { key: "a" }, "into");
    l = m.move(l, { key: "d" }, { key: "c" }, "into");
    const [first, second] = l;
    assert.equal(show(m.move(l, { id: second.id }, { id: first.id }, "before")), "[c d] [a b]");
    assert.equal(show(m.move(l, { id: second.id }, { id: first.id }, "into")), "[a b c d]");
    assert.equal(m.move(l, { id: first.id }, { key: "b" }, "into"), l);   // kendi içine bırakılamaz
    assert.equal(show(m.move(m.move(l, { key: "c" }, { key: "d" }, "after"), { key: "d" }, { key: "a" }, "into")), "[a d b] [c]");

    const tracks = m.layoutKeys(l).map(key => ({ key, group: m.groupOf(l, key)?.id }));
    assert.deepEqual(m.toLayout(tracks, l.filter(it => it.id)), l);
    assert.equal(show(m.wrap(l, "a")), "[b] [a] [c d]");
});
