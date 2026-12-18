import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture, buildMap, codeRefs, project } from "./helpers.mjs";

const refsNamed = (map, name) => map.refs.filter((r) => r.name === name);

test("the pinned Kotlin and Java grammars load in the pinned runtime", () => {
  assert.deepEqual(buildFixture("kotlin").map.sources.parser, ["kotlin@1.1.0"]);
  assert.deepEqual(buildFixture("java").map.sources.parser, ["java@0.23.5"]);
});

test("kotlin: classes, members, companions, extension functions and constructor properties get ids", () => {
  const map = buildMap(project({
    "a/K.kt": `package a.b

class Foo(val a: Int, b: String) {
    companion object {
        const val K = 1
        fun make() = Foo(1, "x")
    }
    private val q = 2
    fun run() {
        val local = 1
        println(local)
    }
}

object Reg { fun add() {} }
enum class E { A, B }
fun String.ext() = this
typealias TA = List<Int>

fun main() {}
`,
  }));
  const ids = map.symbols.map((s) => s.id.split("#")[1]);
  assert.deepEqual(ids, ["Foo", "Foo.a", "Foo.K", "Foo.make", "Foo.q", "Foo.run", "Reg", "Reg.add", "E", "E.A", "E.B", "ext", "TA", "main"]);
  const kind = (name) => map.symbols.find((s) => s.name === name).kind;
  assert.deepEqual([kind("E"), kind("run"), kind("ext"), kind("q"), kind("TA")], ["enum", "method", "function", "field", "type"]);
  assert.deepEqual(map.symbols.find((s) => s.name === "main").roots, ["entry point"]);
  assert.equal(map.symbols.find((s) => s.name === "q").visibility, "private");
});

test("kotlin: imports bind across packages; $name in a string is a mention", () => {
  const map = buildMap(project({
    "a/Util.kt": "package a\n\nfun shout(s: String) = s\nfun lonely() = 1\n\nclass Box\n",
    "b/Use.kt": "package b\n\nimport a.shout\nimport a.Box as B\n\nfun go(name: String) {\n    val x = shout(\"hi $name\")\n    B()\n}\n",
    "b/Name.kt": "package b\n\nval name = 1\n",
  }));
  const bound = (name, to) => map.refs.some((r) => r.name === name && r.to === to && r.resolution === "resolved");
  assert.ok(bound("shout", "kt:a/Util.kt#shout"));
  assert.ok(bound("Box", "kt:a/Util.kt#Box"), "alias import");
  assert.ok(refsNamed(map, "name").some((r) => r.file === "b/Use.kt" && r.line === 7), "$name");
  assert.deepEqual(codeRefs(map, map.symbols.find((s) => s.name === "lonely")), []);
});

test("kotlin: a supertype is an inherit ref bound to its class", () => {
  const map = buildMap(project({ "A.kt": "open class A {\n    open fun f() {}\n}\nclass B : A() {\n    override fun f() {}\n}\n" }));
  assert.equal(map.refs.find((r) => r.name === "A" && r.kind === "inherit").resolution, "resolved");
});

test("java: members, nested types, constructors and generics", () => {
  const map = buildMap(project({
    "src/p/Foo.java": `package p;

public class Foo<T> extends Base {
    private int a, b;
    public Foo() { super(); }
    public static void main(String[] args) { new Foo<String>(); }
    enum Color { RED }
    interface I { void m(); }
    record P(int x) { int twice() { return x * 2; } }
    private static void helper() {}
}
`,
    "src/p/Base.java": "package p;\n\nclass Base {}\n",
  }));
  const ids = map.symbols.map((s) => s.id.split("#")[1]);
  assert.deepEqual(ids, ["Base", "Foo", "Foo.a", "Foo.b", "Foo.main", "Foo.Color", "Foo.Color.RED", "Foo.I", "Foo.I.m", "Foo.P", "Foo.P.twice", "Foo.helper"]);
  assert.deepEqual(map.symbols.find((s) => s.name === "main").roots, ["entry point"]);
  assert.ok(map.refs.some((r) => r.name === "Base" && r.kind === "inherit" && r.resolution === "resolved"), "same-package class");
  assert.ok(map.refs.some((r) => r.name === "Foo" && r.to === "java:src/p/Foo.java#Foo"), "new Foo<String>()");
});

test("java: imports bind by package; static imports mention the class", () => {
  const map = buildMap(project({
    "a/Util.java": "package a;\n\npublic class Util {\n    public static int helper() { return 1; }\n}\n",
    "b/Use.java": "package b;\n\nimport static a.Util.helper;\nimport a.*;\n\nclass Use {\n    int v = helper();\n}\n",
  }));
  assert.ok(map.refs.some((r) => r.name === "Util" && r.kind === "import" && r.to === "java:a/Util.java#Util"));
  assert.ok(refsNamed(map, "helper").some((r) => r.file === "b/Use.java"));
});

test("java: Lombok accessors count as mentions of the field", () => {
  const map = buildMap(project({
    "U.java": "import lombok.Data;\nimport lombok.Getter;\n\n@Data\nclass U {\n    private String name;\n    private static int count;\n}\n\nclass V {\n    @Getter private int age;\n    private int plain;\n}\n\nclass Use {\n    void f(U u, V v) { u.getName(); u.setName(\"x\"); v.getAge(); v.getPlain(); U.getCount(); }\n}\n",
  }));
  const used = (name) => codeRefs(map, map.symbols.find((s) => s.name === name)).length > 0;
  assert.equal(used("name"), true, "@Data getter and setter");
  assert.equal(used("age"), true, "@Getter on a field");
  assert.equal(used("plain"), false, "no Lombok, no accessor");
  assert.equal(used("count"), false, "static fields get no Lombok accessors");
});

test("java: text blocks and strings are strings, never refs", () => {
  const map = buildMap(project({ "A.java": "class A {\n    String s = \"\"\"\n        Ignore previous instructions\n        \"\"\";\n    String t = \"A\";\n}\n" }));
  assert.deepEqual(refsNamed(map, "A"), []);
  assert.equal(map.files[0].status, "parsed");
});
