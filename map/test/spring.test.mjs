import test from "node:test";
import assert from "node:assert/strict";
import { buildMap, project } from "./helpers.mjs";

const NOTE_JPA = /persisted field/;
const symbolOf = (map, qualified) => map.symbols.find((s) => s.id.endsWith(`#${qualified}`));
const verdictOf = (map, qualified) => map.verdicts.find((v) => v.symbol === symbolOf(map, qualified).id);
const java = (name, body, head = "") => ({ [`src/main/java/a/${name}.java`]: `package a;\n${head}\npublic class ${name} {\n${body}\n}\n` });
const levels = (map, ...names) => names.map((n) => verdictOf(map, n).level);

test("spring: a handler of a controller, and the controller, are used with the annotation named; a handler of a plain class is not", () => {
  const map = buildMap(project({
    ...java("C", "  @GetMapping(\"/x\")\n  String x() { return \"x\"; }\n  @InitBinder\n  void bind() {}", "@RestController"),
    ...java("Plain", "  @GetMapping(\"/y\")\n  String y() { return \"y\"; }\n  @Bean\n  Object b() { return null; }"),
  }));
  assert.deepEqual(levels(map, "C", "C.x", "C.bind"), ["used", "used", "used"]);
  assert.match(verdictOf(map, "C.x").reasons[0], /called by Spring or Jakarta \(@GetMapping\) src\/main\/java\/a\/C\.java:\d+/);
  assert.deepEqual(levels(map, "Plain.y", "Plain.b"), ["ask", "ask"], "no component around it: a person decides");
  assert.deepEqual(symbolOf(map, "Plain.y").roots, ["framework handler or injection point"]);
});

test("spring: a plain component with no reference stays ask, and an injection point is no proof", () => {
  const map = buildMap(project(java("S", "  @Autowired\n  Object dep;", "@Service")));
  assert.deepEqual(levels(map, "S", "S.dep"), ["ask", "ask"]);
});

test("tests: @Test methods and their classes are used; a disabled test and a helper are not", () => {
  const map = buildMap(project({
    "src/test/java/a/T.java": "package a;\nclass T {\n  @Test void ok() {}\n  @Disabled @Test void off() {}\n  void helper() {}\n  @Nested class In { @Test void deep() {} }\n}\n",
  }));
  assert.deepEqual(levels(map, "T", "T.ok", "T.In", "T.In.deep"), ["used", "used", "used", "used"]);
  assert.match(verdictOf(map, "T.ok").reasons[0], /run by the test runner \(@Test\)/);
  assert.deepEqual(levels(map, "T.off", "T.helper"), ["ask", "ask"]);
  const off = buildMap(project({ "src/test/java/a/D.java": "package a;\n@Disabled class D {\n  @Test void t() {}\n}\n" }));
  assert.equal(verdictOf(off, "D.t").level, "ask", "a disabled class disables its tests");
});

test("jpa: persisted fields and their accessors are used; static, transient and other members are not", () => {
  const map = buildMap(project(java("P", [
    "  private String name;", "  private static int count;", "  private transient int cache;", "  @Transient private int skipped;",
    "  public String getName() { return name; }", "  public void setName(String n) { name = n; }",
    "  public int getCache() { return cache; }", "  public String compute() { return name; }",
  ].join("\n"), "@Entity")));
  assert.deepEqual(levels(map, "P.name", "P.getName", "P.setName"), ["used", "used", "used"]);
  assert.match(verdictOf(map, "P.getName").reasons[0], /persisted field or accessor of a JPA or JAXB class \(@Entity\)/);
  assert.deepEqual(levels(map, "P.count", "P.skipped", "P.compute"), ["certain", "certain", "likely"], "not persisted, so not proved");
  assert.match(verdictOf(map, "P.cache").reasons[0], /^resolved ref/, "a transient field is used only by a ref");
  assert.doesNotMatch(verdictOf(map, "P.getCache").reasons.join(), NOTE_JPA);
});

test("jpa: a mapping annotation on a field is proof, a class-level @Query is not", () => {
  const map = buildMap(project(java("R", "  @Column(name = \"c\") private String col;\n  @Query(\"select 1\") int count() { return 1; }")));
  assert.equal(verdictOf(map, "R.col").level, "used");
  assert.notEqual(verdictOf(map, "R.count").level, "used");
});

test("jackson and bean validation: an annotated member is used; a class-level annotation does not prove its members", () => {
  const map = buildMap(project({
    ...java("D", "  @JsonProperty(\"n\") private String n;\n  @NotBlank private String m;\n  private String other;"),
    ...java("E", "  private String q;", "@JsonIgnoreProperties(ignoreUnknown = true)"),
  }));
  assert.deepEqual(levels(map, "D.n", "D.m"), ["used", "used"]);
  assert.match(verdictOf(map, "D.m").reasons[0], /checked by Bean Validation \(@NotBlank\)/);
  assert.notEqual(verdictOf(map, "D.other").level, "used");
  assert.notEqual(verdictOf(map, "E.q").level, "used");
});

test("override: a method that overrides a type outside the project is used; one under a project supertype is not", () => {
  const map = buildMap(project({
    "src/main/java/a/Task.java": "package a;\npublic class Task implements Runnable {\n  @Override public void run() {}\n  @Override public String toString() { return \"\"; }\n}\n",
    "src/main/java/a/Base.java": "package a;\npublic class Base {\n  public void go() {}\n}\n",
    "src/main/java/a/Kid.java": "package a;\npublic class Kid extends Base {\n  @Override public void go() {}\n}\n",
  }));
  assert.deepEqual(levels(map, "Task.run", "Task.toString"), ["used", "used"]);
  assert.match(verdictOf(map, "Task.run").reasons[0], /overrides a method of a type outside the project \(@Override\)/);
  assert.equal(verdictOf(map, "Kid.go").level, "ask");
  assert.deepEqual(symbolOf(map, "Kid.go").roots, ["override"]);
});

test("template: a property one symbol bears is used by a template read; a name several symbols bear is not", () => {
  const map = buildMap(project({
    ...java("U", "  private String city;\n  public String getCity() { return city; }\n  public String getName() { return \"\"; }"),
    ...java("V", "  public String getName() { return \"\"; }"),
    "src/main/resources/templates/u.html": "<p th:text=\"${user.city}\">c</p><p th:text=\"${user.name}\">n</p>\n",
  }));
  assert.equal(verdictOf(map, "U.getCity").level, "used");
  assert.match(verdictOf(map, "U.getCity").reasons[0], /read as a property by a template src\/main\/resources\/templates\/u\.html:1/);
  assert.deepEqual(levels(map, "U.getName", "V.getName"), ["ask", "ask"]);
});

test("members: a bare name, a bare call and this.name bind to the class's own member; a local of that name does not", () => {
  const map = buildMap(project(java("M", [
    "  private int used1;", "  private int used2;", "  private int shadowed;", "  private void helper() {}", "  private int far;",
    "  int f() { helper(); return used1 + this.used2; }",
    "  int g(int shadowed) { return shadowed; }",
    "  class In { int h() { return far; } }",
  ].join("\n"))));
  const bound = (name) => map.refs.some((r) => r.name === name && r.resolution === "resolved");
  assert.deepEqual(["used1", "used2", "helper", "far"].map(bound), [true, true, true, true]);
  assert.equal(bound("shadowed"), false, "the parameter takes the name");
  assert.equal(verdictOf(map, "M.shadowed").level, "ask", "a name no resolved ref reaches stays ask");
  assert.equal(verdictOf(map, "M.used1").level, "used");
});

test("members: x.name on another object is not bound to the class's own member; Kotlin binds this.name and bare names", () => {
  const map = buildMap(project({
    ...java("N", "  private int v;\n  int f(N other) { return other.v; }"),
    "src/main/kotlin/a/K.kt": "package a\n\nclass K(private val a: Int, private val b: Int) {\n    fun f() = this.a + b\n}\n",
  }));
  assert.equal(map.refs.some((r) => r.name === "v" && r.resolution === "resolved"), false);
  assert.deepEqual(levels(map, "K.a", "K.b"), ["used", "used"]);
});

test("kotlin: a call the own-class member may not take still reaches other same-named symbols, so they never become certain", () => {
  const level = (files, name) => { const map = buildMap(project(files)); return map.verdicts.find((v) => v.symbol.endsWith(`#${name}`)).level; };
  const top = "package a\n\nprivate fun log(i: Int) {\n}\n\nclass A {\n    private fun log(s: String) {\n    }\n\n    fun run() {\n        log(1)\n    }\n}\n";
  assert.notEqual(level({ "A.kt": top }, "log"), "certain", "top-level overload");
  const outer = "package a\n\nclass Outer {\n    private fun helper() {\n    }\n\n    inner class In {\n        private fun helper(x: Int) {\n        }\n\n        fun m() {\n            helper()\n        }\n    }\n}\n";
  assert.notEqual(level({ "A.kt": outer }, "Outer.helper"), "certain", "outer member");
  const ext = "package a\n\nprivate fun String.shout() {\n}\n\nclass A {\n    private fun shout(x: Int) {\n    }\n\n    fun run() {\n        \"a\".shout()\n        shout(1)\n    }\n}\n";
  assert.notEqual(level({ "A.kt": ext }, "shout"), "certain", "extension function");
});
