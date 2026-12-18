# Profile: Java (Spring, JPA, Lombok, legacy web apps)

Adds to `core.md`.

## Limits
- Constructor injection; no field `@Autowired`. No `@Autowired` on a setter that nothing else calls.
- No raw types, no `catch (Exception)` or `catch (Throwable)` unless it rethrows, no `System.out`/`printStackTrace` (use the logger), no `null` returned where `Optional` or an empty collection fits.
- One mapping layer per concern: an entity is not also the API model. One transaction boundary per use case (`@Transactional` on the service, not on every layer).
- Lombok: `@Data` only on plain data holders; never on JPA entities (use `@Getter`/`@Setter` and your own `equals`/`hashCode`). Do not hand-write what Lombok already writes in the same class.

## Unused code also means
Unused `import`s, private methods and fields, Spring beans and `@Configuration` classes, `@Bean` methods, `<bean>` entries in XML, MyBatis mapper methods and statements, JPA entities and named queries, `web.xml` servlets and filters, JSP/Thymeleaf templates, `.properties` keys and message-bundle keys in every locale, Maven/Gradle dependencies, and generated sources whose generator is gone.

## Security (OWASP ASVS / Top 10)
- `PreparedStatement`, JPA parameters or the Criteria API; no string-built SQL, JPQL or HQL (`createQuery("... " + input)`).
- No Java deserialization of outside data (`ObjectInputStream`), no polymorphic Jackson typing (`enableDefaultTyping`, `@JsonTypeInfo(use = CLASS)`) on outside input; XML parsers (`DocumentBuilderFactory`, `SAXParserFactory`, `XMLInputFactory`) with DTDs and external entities off.
- `ProcessBuilder` with separate arguments, never `sh -c` with outside input; no SpEL or OGNL evaluated on outside input.
- Check paths against traversal (`Path.normalize()` plus a `startsWith(root)` check) and zip entry names against zip-slip.
- Spring Security: authorisation on the server for every route and object (`@PreAuthorize`), CSRF on, no `permitAll` on a wildcard, `BCryptPasswordEncoder` or Argon2 for passwords, secrets from the environment or a vault, not in `application.properties`.
- Output encoding in JSP and templates (`<c:out>`, `th:text`, not `th:utext` or raw `${}` in HTML); `SecureRandom` for tokens; TLS with the default trust manager and hostname verification.
- Actuator endpoints not exposed without authentication; no stack traces in responses.
- OWASP `dependency-check` or the build's own audit clean for high/critical.

## Hidden references (clean-up)
Spring stereotypes and handlers (`@Component`, `@Service`, `@Repository`, `@Controller`, `@Configuration`, `@Bean`, `@*Mapping`, `@Scheduled`, `@EventListener`), Spring XML (`<bean class>`, `ref`, `factory-method`, `init-method`), `spring.factories` and `AutoConfiguration.imports`, JPA `@Entity`/`@Embeddable` fields, `@Query`/`@NamedQuery` names, `persistence.xml` and `orm.xml`, `META-INF/services/*` and `ServiceLoader`, `Class.forName("...")` and `getMethod`/`getDeclaredField` by name, Jackson `@JsonProperty`/`@JsonCreator` and getters/setters read as bean properties, `Serializable` hooks (`readObject`, `writeObject`, `readResolve`, `serialVersionUID`), JSP EL (`${user.name}` calls `getName()`/`isName()`), Thymeleaf `th:*` expressions, `web.xml` servlet, filter and listener classes, MyBatis mapper XML, JUnit/TestNG annotations, `main`, and interface or `@Override` methods. Lombok writes accessors at compile time: a field read only through `getX()` is used. Generated sources (`target/generated-sources`, `build/generated`) hide references; with annotation processors (MapStruct, Dagger, AutoValue) and no generated folder in the project, treat the classes as **ask**.

## Tools (reviewer uses their output when the project has them)
- Error Prone (`UnusedMethod`, `UnusedVariable`, `UnusedNestedClass`) in the compile step, and PMD 7 (`UnusedPrivateMethod`, `UnusedPrivateField`, `UnusedLocalVariable`, `UnusedFormalParameter`, `CognitiveComplexity`) with its CPD duplicate finder. Their findings feed the **certain** level.
- SpotBugs with the find-sec-bugs plugin for unused fields (`URF_`, `UPM_`) and security bugs. Checkstyle or PMD with the core limits: cognitive complexity 15, cyclomatic complexity 10, method length 40, nesting 3, parameters 5, file length 400.
- JaCoCo coverage: clean-up in code with no coverage needs tests first (core rule 6).
- OpenRewrite `RemoveUnusedImports` is a safe mechanical remover for **certain** batches; its private-method and private-field recipes are under a source-available licence, so check yours before use. Look up current versions of all of these.

## If the reference map is available
The map's Java rules are the list above: Spring, JPA, Jackson, serialization hooks, JSP/Thymeleaf expressions, `web.xml`, MyBatis, `META-INF/services`, `Class.forName` and Lombok accessors; they also apply to Kotlin on the JVM. Where the evidence is in the code, the map says **used** and names it: a `@*Mapping` or `@Bean` method in a Spring component, a `@Test`, the persisted fields and accessors of an `@Entity`, a `@JsonProperty` or `@NotBlank` member, an `@Override` of a library type, a template property one symbol bears. A bare name or `this.x` binds to the member of its own class. What stays **ask** is what the map cannot see: `owner.addPet()` on a receiver of unknown type, an `@Override` under a project supertype, an unreferenced `@Component`, `main`. Pass PMD, CPD, SpotBugs, Error Prone, jdeps and JaCoCo output with `--reports`: tools corroborate **certain** and JaCoCo marks what has tests; the map never runs them. With annotation processors and no generated folder, the affected classes stay **ask**.
