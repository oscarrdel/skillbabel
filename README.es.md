# skillbabel

**Tu skill de agente funciona en inglés. ¿Funciona en español?**

skillbabel mide si una [Agent Skill](https://agentskills.io) se activa cuando la gente le escribe a su agente de código en otros idiomas, y reescribe la descripción de la skill cuando no lo hace.

![skillbabel probando una skill en varios idiomas y luego arreglando su descripción](docs/demo.gif)

> Estado: en desarrollo. Todo funciona con Claude Code; el soporte para Codex CLI y Gemini CLI es experimental. · [Read in English](README.md)

## Instalación

```bash
npm install -g skillbabel
```

Necesitas Node.js 22+ y [Claude Code](https://docs.claude.com/en/docs/claude-code) instalado y con sesión iniciada. No hace falta otra API key: skillbabel usa tu propio Claude Code.

```bash
skillbabel init ./mi-skill   # escribe prompts de prueba en 10 idiomas (sube .skillbabel/tests.json al repo)
skillbabel test ./mi-skill   # los corre contra el agente y muestra el reporte
skillbabel fix  ./mi-skill   # reescribe la descripción para los idiomas que fallan (--write la aplica)
```

## Ejemplo de reporte

Una corrida real de la [skill de ejemplo](examples/commit-helper/SKILL.md), cuya descripción está solo en inglés, con Claude Code en `--model haiku` y 2 repeticiones por prompt:

```
skillbabel · commit-helper · Claude Code 2.1.332 (haiku)
41 prompts × 2 trials = 82 runs in 1m15s

  Language        Activation            Mixed   False act.   Other skills
  en English      ██░░░░░░░░  17% 1/6   —        25% 1/4     —
  es Spanish      █████░░░░░  50% 4/8   0/2       0% 0/4     —
  pt Portuguese   ██████░░░░  63% 5/8   1/2       0% 0/4     —
  zh Chinese      ██████░░░░  63% 5/8   1/2       0% 0/4     —
  ja Japanese     ██████░░░░  63% 5/8   2/2       0% 0/4     —
  hi Hindi        █░░░░░░░░░  13% 1/8   0/2       0% 0/4     —
  ar Arabic       ████░░░░░░  38% 3/8   0/2       0% 0/4     —
  ───────────────────────────────────────────────────────────────────────
  Babel Score  ██████████ 100/100  non-English avg 48% ÷ English 17%
```

Haiku falla esta skill en todos los idiomas, incluido el inglés. El Babel Score marca 100 de todos modos porque mide cuánto de la activación en inglés sobrevive en otros idiomas, y aquí el inglés también es débil; `--min-activation 60` haría fallar esta corrida. Con `--model sonnet`, o con el modelo por defecto de Claude Code, la misma skill se activó en todos los prompts de los siete idiomas.

## Cómo funciona

1. **`init`** le pide a Claude Code que escriba, para cada idioma, 3 peticiones que un hablante nativo realmente escribiría para la tarea, 2 peticiones parecidas que no deben activar la skill y 1 petición que mezcla el idioma con inglés. No son traducciones de tu descripción. Se guardan en `.skillbabel/tests.json`: revísalas, edítalas y súbelas al repositorio.
2. **`test`** copia la skill a un sandbox vacío, inicia el agente en modo headless para cada prompt y observa su flujo de eventos. En cuanto el agente carga la skill, la corrida se corta, así que no se gastan tokens en la tarea. Las herramientas que escriben archivos o ejecutan comandos quedan bloqueadas, y tus skills globales quedan fuera.
3. El reporte muestra la activación por idioma, las falsas activaciones en las peticiones parecidas, cualquier otra skill que tomó el control y el **Babel Score**.
4. **`fix`** le da a Claude los prompts que fallaron y le pide una descripción que mantenga el núcleo en inglés y agregue frases de activación cortas en los idiomas que fallaron. Solo se queda con la descripción nueva si una nueva corrida demuestra que ayuda.

### El Babel Score

```
Babel Score = activación promedio en idiomas no ingleses ÷ activación en inglés × 100   (tope de 100)
```

Responde a "¿cuánto de la activación en inglés sobrevive en otros idiomas?". Es relativo al inglés a propósito: si la descripción falla en inglés hay que arreglar eso primero, así que cuando la activación en inglés es 0 el puntaje no se calcula y skillbabel te lo dice. Como es relativo y tiene tope, una base débil en inglés puede dar 100 igual (mira el ejemplo de arriba). En CI, combina `--min-score` con `--min-activation`, que exige que cada idioma alcance por sí solo un mínimo de activaciones.

### Comandos

**`skillbabel init <skill-dir>`** lee y valida el `SKILL.md` y escribe los prompts de prueba con `claude -p` (salida JSON).

<details>
<summary>Opciones</summary>

| Opción | Descripción |
|---|---|
| `--langs es,zh,ja` | Idiomas a generar. Por defecto: `en,es,pt,fr,de,zh,ja,ko,hi,ar` |
| `--model <modelo>` | Modelo que usa Claude Code para escribir los prompts |
| `-f, --force` | Sobrescribe un `tests.json` existente |

</details>

**`skillbabel test <skill-dir>`** corre cada prompt y muestra el reporte. Antes de empezar dice cuántas sesiones va a abrir y pide confirmación. El resultado completo se guarda en `.skillbabel/last-run.json` (`last-run-all.json` con `--agent all`), que skillbabel deja fuera de git con su propio `.gitignore`.

<details>
<summary>Opciones y códigos de salida</summary>

| Opción | Descripción |
|---|---|
| `--agent <agente>` | `claude` (por defecto), `codex`, `gemini`, o `all` para comparar todos los agentes instalados. Ver [Agentes](#agentes) |
| `--langs <códigos>` | Prueba solo estos idiomas |
| `--trials <n>` | Repite cada prompt n veces (por defecto 1). La activación no es determinista; más repeticiones dan números más estables |
| `--concurrency <n>` | Sesiones en paralelo (por defecto 4) |
| `--timeout <segundos>` | Tiempo máximo por corrida (por defecto 90) |
| `--model <modelo>` | Modelo que usa el agente (por defecto, el del agente). Con varios agentes: `--model claude=haiku,codex=gpt-5-mini` |
| `-y, --yes` | Salta la confirmación |
| `--json` | Imprime el reporte completo como JSON |
| `--markdown <archivo>` | Escribe además un reporte en Markdown |
| `--min-score <n>` | Sale con código 1 si el Babel Score es menor que n |
| `--min-activation <porcentaje>` | Sale con código 1 si algún idioma se activa en menos de ese porcentaje de sus prompts positivos |
| `-v, --verbose` | Lista cada prompt que salió mal |

Códigos de salida: `0` éxito, `1` por debajo de `--min-score` o `--min-activation`, `2` error de uso o de configuración.

</details>

**`skillbabel fix <skill-dir>`** reescribe la descripción:

1. Mide la descripción actual, o reutiliza la última corrida de `test` si usó la misma descripción, agente, modelo y prompts.
2. Le pide a Claude una descripción nueva a partir de la actual y de los prompts que fallaron.
3. Rechaza candidatas de más de 1024 caracteres, con etiquetas XML o con texto copiado de los prompts de prueba (4 o más palabras seguidas, o 8 o más caracteres en chino, japonés o tailandés), para que la descripción no se memorice el examen.
4. Vuelve a correr todos los prompts y acepta la candidata solo si sube la activación en los idiomas no ingleses, el inglés no empeora y las falsas activaciones no aumentan. Si no, los motivos vuelven a Claude, hasta 3 intentos.

Por defecto es una simulación: muestra un diff por palabras y los puntajes de antes y después, y guarda la propuesta. El mismo comando con `--write` la aplica sin correr nada de nuevo, y solo cambia el valor de `description` en el `SKILL.md`. Una corrida real (haiku, cinco idiomas):

```
Description (176 → 596 characters)
  Writes clear Conventional Commits messages from staged git changes. Use when … for a commit.{+ Also use
  for requests in other languages, e.g. es: "mensaje de commit", "redactar el commit"; ja: "コミットメッセージ",
  "件名と本文"; hi: "कमिट मैसेज"; ar: "رسالة commit", … +}

  Activation         before      after
  en English            67%  →     67%
  es Spanish            50%  →     75% ▲
  ja Japanese           75%  →    100% ▲
  hi Hindi              50%  →     75% ▲
  ar Arabic             50%  →    100% ▲
  ─────────────────────────────────────
  Babel Score            84  →    100 ▲
  False activations      0%  →     0%
```

<details>
<summary>Opciones y códigos de salida</summary>

| Opción | Descripción |
|---|---|
| `--write` | Escribe la descripción aceptada en `SKILL.md` |
| `--attempts <n>` | Candidatas a probar, de 1 a 3 (por defecto 3) |
| `--writer-model <modelo>` | Modelo que usa Claude Code para escribir las descripciones |
| `--fresh` | Ignora la línea base y la propuesta guardadas, y mide de nuevo |
| `-v, --verbose` | Muestra cada descripción candidata |
| `--agent`, `--langs`, `--trials`, `--concurrency`, `--timeout`, `--model`, `-y` | Igual que en `test` (un agente a la vez) |

Códigos de salida: `0` se encontró una descripción mejor (o no había nada que arreglar), `1` ninguna candidata pasó, `2` error de uso o de configuración.

</details>

**`skillbabel badge <skill-dir>`** imprime un badge de [shields.io](https://shields.io) con el puntaje de la última corrida, con un color que va de rojo (menos de 30) a verde brillante (90 o más). `--link <url>` lo convierte en un enlace.

```bash
$ skillbabel badge examples/commit-helper
![babel score 87](https://img.shields.io/badge/%F0%9F%8C%8D%20babel%20score-87-green)
```

### Detección y aislamiento (Claude Code)

Cada corrida ocurre en una carpeta temporal nueva que solo contiene una copia de la skill en `.claude/skills/<name>/`:

```
claude -p --output-format stream-json --verbose --no-session-persistence
       --setting-sources project --strict-mcp-config --exclude-dynamic-system-prompt-sections
       --permission-mode dontAsk --allowedTools Skill,Read,Glob,Grep
       --disallowedTools Bash,PowerShell,Write,Edit,NotebookEdit,Task,WebFetch,WebSearch,...
```

- El prompt va por stdin, así llega intacto en cualquier escritura (CJK, árabe, devanagari).
- Una corrida cuenta como activada cuando el agente llama a la herramienta `Skill` con el nombre de tu skill o lee su `SKILL.md`. También se corta si otra skill toma el control, o tras 4 llamadas a herramientas sin la skill.
- `--setting-sources project` deja fuera `~/.claude/skills`, tu configuración de usuario y tus plugins, y tu sesión sigue funcionando. Las skills que trae Claude Code de fábrica se quedan: todos los usuarios las tienen, así que son competencia justa, y el reporte las nombra cuando ganan.
- Las corridas que fallan (API saturada, límite de uso, sesión no iniciada) quedan fuera de los porcentajes y se reportan como errores. Si las primeras 4 corridas fallan todas, skillbabel se detiene.

### Agentes

| Agente | `--agent` | Estado | Carpeta de la skill en el sandbox | Señal de activación |
|---|---|---|---|---|
| Claude Code | `claude` | Estable | `.claude/skills/` | Llamada a la herramienta `Skill`, o lectura del `SKILL.md` |
| Codex CLI | `codex` | Experimental | `.agents/skills/` | Un comando que lee el `SKILL.md`, o una respuesta que nombra la skill |
| Gemini CLI | `gemini` | Experimental | `.gemini/skills/` | Llamada a `activate_skill`, o lectura del `SKILL.md` |

`--agent all` corre los mismos prompts contra cada agente instalado, se salta los que no están instalados o no tienen sesión iniciada, y muestra una columna por agente:

```
  Language            Claude Code   Codex CLI*
  en English                 100%         100%
  es Spanish                 100%         100%
  ja Japanese                100%         100%
  ────────────────────────────────────────────
  Babel Score                 100          100
  False activations            0%           0%
```

<details>
<summary>Detalles de Codex CLI</summary>

- Corre `codex exec --json --ephemeral --skip-git-repo-check --ignore-user-config --sandbox read-only`, con el prompt por stdin. Inicia sesión antes con `codex login` (o define `CODEX_API_KEY`).
- **Aislamiento.** Codex también carga skills de `~/.agents/skills`, de carpetas de administración y de plugins. Antes de la primera corrida, skillbabel lee la lista de skills que Codex le mostraría al modelo (`codex debug prompt-input`, que no llama al modelo) y deshabilita cada skill de usuario, de administración y de plugins por la ruta exacta de su `SKILL.md`. Las skills de sistema de Codex se quedan. Deshabilitar por ruta conserva tu skill del sandbox aunque también tengas una copia global con el mismo nombre.
- **Detección.** El modelo abre el `SKILL.md` con un comando de shell, así que un comando que lee `<skill>/SKILL.md` cuenta como activación. Las instrucciones de Codex también le piden al modelo anunciar una skill la primera vez que la usa, así que una respuesta que nombra la skill también cuenta. En Windows, el sandbox de solo lectura de Codex bloquea todos los comandos, así que el anuncio es la única señal visible. Esa parte es heurística, y por eso Codex es experimental.
- Cada sesión de Codex envía unos 70.000 tokens de entrada (casi todos desde caché), así que las corridas son más lentas y pesadas que las de Claude Code. En un plan de ChatGPT cuentan para tus límites de Codex; cuando llegas a uno, skillbabel detiene ese agente y sigue con los demás.

</details>

<details>
<summary>Detalles de Gemini CLI</summary>

- Corre `gemini --output-format stream-json --approval-mode plan --skip-trust --extensions none`, con el prompt por stdin. El modo plan es el modo de solo lectura de Gemini CLI; `--skip-trust` hace falta porque Gemini CLI solo carga skills del workspace en carpetas de confianza.
- **Aislamiento.** Tus propias skills de `~/.gemini/skills` y `~/.agents/skills` se deshabilitan por nombre en el `.gemini/settings.json` del sandbox (`skills.disabled`), y las extensiones se desactivan.
- **Detección.** Una llamada a `activate_skill` con el nombre de la skill (los nombres de los campos salen del código fuente de Gemini CLI), o un `read_file` de su `SKILL.md`.
- Necesita `GEMINI_API_KEY` o una sesión de Google guardada. Este runner se construyó a partir de la ayuda, el código y la documentación de Gemini CLI, y se probó contra un agente falso que habla su formato de eventos, pero todavía no con corridas reales. Google reemplazó Gemini CLI por Antigravity CLI para usuarios gratuitos y de Google One en junio de 2026.

</details>

### GitHub Action

Haz fallar un pull request cuando el puntaje baje. Antes, genera `tests.json` localmente con `skillbabel init` y súbelo al repositorio; la action solo corre las pruebas, así los resultados se pueden comparar.

```yaml
name: skillbabel
on: pull_request

jobs:
  babel:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: OWNER/skillbabel@v1   # reemplaza OWNER por el dueño del repositorio
        with:
          skill-dir: skills/commit-helper
          langs: en,es,zh,ja
          min-score: 80
          min-activation: 60
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Agrega tu API key de Anthropic como secret del repositorio con el nombre `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions); con una suscripción de Claude puedes pasar `claude-code-oauth-token` en su lugar (`claude setup-token`). La action corre en `node24`, instala Claude Code en runners Linux y macOS si no está, escribe el reporte en el resumen del job y deja los outputs `babel-score`, `badge` y `report`.

<details>
<summary>Inputs</summary>

| Input | Descripción |
|---|---|
| `skill-dir` | Directorio con `SKILL.md` y `.skillbabel/tests.json` (obligatorio) |
| `langs` | Idiomas a probar, p. ej. `en,es,zh`. Por defecto: todos los de `tests.json` |
| `min-score` | Hace fallar el paso por debajo de este Babel Score. Vacío: solo reporta |
| `min-activation` | Hace fallar el paso si algún idioma se activa en menos de este porcentaje de sus prompts positivos |
| `model` | Modelo que usa Claude Code, p. ej. `haiku`. Por defecto: el de Claude Code |
| `trials` | Corridas por prompt (por defecto 1) |
| `concurrency` | Sesiones en paralelo (por defecto 4) |
| `anthropic-api-key` | API key, desde un secret |
| `claude-code-oauth-token` | Token de suscripción, en lugar de la key |
| `claude-code-version` | Versión a instalar si falta: un número, `stable` (por defecto) o `latest` |

</details>

### Leaderboard

`scripts/leaderboard.ts` mide una lista de skills que tú eliges (repositorios git o carpetas locales) y escribe `LEADERBOARD.md`, ordenado por Babel Score. Copia cada skill a una carpeta temporal antes de medirla y nunca hace scraping de marketplaces.

```bash
npm run leaderboard -- skills.json --langs en,es,zh,ja --model haiku
```

Mira [`scripts/leaderboard.example.json`](scripts/leaderboard.example.json) para el formato de la lista.

## Por qué importa

- **Las skills se eligen antes de leerse.** Un agente decide si carga una skill solo por su nombre y su descripción. Si la descripción no coincide con cómo pide las cosas el usuario, la skill nunca se carga, y nadie se entera: ni el usuario ni el autor. El usuario simplemente concluye que el agente no sabe hacerlo.
- **Las descripciones están en inglés; las peticiones muchas veces no.** Casi todas las skills publicadas se describen en inglés, mientras que muchos devs le hablan a su agente en su propio idioma y mezclan palabras técnicas en inglés.
- **Depende de la skill y del modelo.** En nuestras corridas, la skill de ejemplo se activó en todos los prompts de siete idiomas con Claude Sonnet y Opus, y en entre 13% y 63% de los prompts con Haiku, según el idioma. No puedes saber dónde está tu skill sin medir, y medir cuesta centavos.
- **El arreglo suele ser pequeño.** Unas pocas frases cortas en los idiomas que fallan, que se quedan solo si una nueva corrida demuestra que ayudan sin atraer peticiones que no tienen nada que ver.

## Preguntas frecuentes

**¿Cuánto cuesta?** Cada prompt es una sesión corta del agente, y los prompts que activan la skill se cortan antes. Según nuestras corridas con Claude Code: `init` para 10 idiomas cuesta unos $0.20 con el modelo por defecto; un `test` completo de 59 prompts cuesta entre $1.50 y $2.50 con el modelo por defecto (Opus) y menos de $0.15 con `--model haiku`. Multiplica por `--trials`. `fix` corre la suite hasta 4 veces más hasta 3 llamadas cortas para escribir descripciones (entre $0.03 y $0.05 cada una). Con una suscripción de Claude, las corridas cuentan para tus límites de uso.

**¿Qué datos se envían?** Tu `SKILL.md` y los prompts de prueba van al proveedor del modelo a través de tu propio CLI de agente, igual que cuando lo usas tú. skillbabel no tiene servidor y no recolecta nada.

**¿Cuáles son los límites?**
- Bloquear la ejecución de comandos cambia un poco el comportamiento: un modelo puede intentar correr `git diff` primero, fallar y responder sin consultar la skill. Los modelos más chicos lo hacen más seguido. `--trials` lo promedia.
- `fix` se evalúa con los mismos prompts que vio, así que su puntaje es optimista. Para una verificación independiente, haz commit de tu `tests.json`, genera prompts nuevos con `init --force` y vuelve a correr `test`.
- Claude Code lee archivos `CLAUDE.md` de las carpetas superiores del directorio de trabajo; el sandbox vive en la carpeta temporal del sistema, así que uno por encima de ella se cargaría. La configuración administrada por tu organización también sigue aplicando.
- Se ignora el modelo que configuraste a nivel de usuario, así que las corridas usan el modelo por defecto del agente salvo que pases `--model`.
- El soporte para Codex y Gemini es experimental (ver [Agentes](#agentes)).

**¿Por qué cambian los resultados entre corridas?** Los modelos no son deterministas. Usa `--trials 3` o más cuando quieras comparar números.

## Cómo contribuir

Las contribuciones son bienvenidas, sobre todo idiomas nuevos y runners para otros agentes. Mira [CONTRIBUTING.md](CONTRIBUTING.md) (en inglés) para la configuración, la estructura del proyecto y una lista de buenos primeros issues.

```bash
npm install
npm test && npm run lint && npm run typecheck
```

## Licencia

[MIT](LICENSE)
