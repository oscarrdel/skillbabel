# skillbabel

**Tu skill de agente funciona en inglés. ¿Funciona en español?**

Los agentes deciden si activan una [Agent Skill](https://agentskills.io) leyendo solo el `name` y la `description` del frontmatter de su `SKILL.md`. Casi todas las descripciones están en inglés, así que quien escribe en español, chino o japonés muchas veces nunca logra que la skill se active.

skillbabel mide la activación de una skill **por idioma** y la resume en un número: el **Babel Score**.

> Estado: en desarrollo. La medición, la corrección, el badge y la GitHub Action funcionan con Claude Code. Más agentes vienen después.

[Read in English](README.md)

## Inicio rápido

Requisitos: Node.js 22+ y [Claude Code](https://docs.claude.com/en/docs/claude-code) instalado y con sesión iniciada (`claude` en el PATH). No necesitas otra API key: skillbabel usa tu propio Claude Code.

```bash
# Desde el código fuente hasta la primera versión en npm
git clone <este repo> && cd skillbabel
npm install && npm run build

# 1. Genera prompts de prueba en 10 idiomas (editables; versiónalos)
node dist/cli.js init examples/commit-helper

# 2. Córrelos contra Claude Code y obtén el reporte
node dist/cli.js test examples/commit-helper

# 3. Reescribe la descripción para los idiomas que fallan (simulación; agrega --write para aplicarla)
node dist/cli.js fix examples/commit-helper
```

Ejemplo de reporte (Claude Code, `--model haiku`, dos idiomas):

```
skillbabel · commit-helper · Claude Code 2.1.330 (haiku)
11 prompts × 1 trial = 11 runs in 20s

  Language      Activation            Mixed   False act.   Other skills
  en English    ███░░░░░░░  33% 1/3   —         0% 0/2     —
  ja Japanese   ████████░░  75% 3/4   1/1       0% 0/2     —
  ─────────────────────────────────────────────────────────────────────
  Babel Score  ██████████ 100/100  non-English avg 75% ÷ English 33%
```

## Comandos

### `skillbabel init <skill-dir>`

Lee y valida el `SKILL.md`, y le pide a Claude Code (`claude -p` con salida JSON) que escriba prompts de prueba en `<skill-dir>/.skillbabel/tests.json`. Por cada idioma se generan:

- **3 positivos**: peticiones que un hablante nativo realmente escribiría para esa tarea. No son traducciones de la descripción.
- **2 negativos**: peticiones parecidas que **no** deben activar la skill.
- **1 positivo con mezcla de idiomas** (solo en idiomas distintos del inglés), como "hazme el commit message de estos cambios", porque los devs mezclan idiomas.

| Opción | Descripción |
|---|---|
| `--langs es,zh,ja` | Idiomas a generar. Por defecto: `en,es,pt,fr,de,zh,ja,ko,hi,ar` |
| `--model <modelo>` | Modelo que usa Claude Code para escribir los prompts |
| `-f, --force` | Sobrescribe un `tests.json` existente |

`tests.json` es JSON plano. Revísalo, edítalo y súbelo al repositorio para que las corridas sean reproducibles.

### `skillbabel test <skill-dir>`

Corre cada prompt contra el agente y detecta si la skill se activó. Antes de empezar muestra cuántas sesiones va a abrir y pide confirmación.

| Opción | Descripción |
|---|---|
| `--langs <códigos>` | Prueba solo estos idiomas |
| `--trials <n>` | Repite cada prompt n veces (por defecto 1). La activación no es determinista; más repeticiones dan números más estables |
| `--concurrency <n>` | Sesiones en paralelo (por defecto 4) |
| `--timeout <segundos>` | Tiempo máximo por corrida (por defecto 90) |
| `--model <modelo>` | Modelo que usa el agente (por defecto, el del agente) |
| `-y, --yes` | Salta la confirmación |
| `--json` | Imprime el reporte completo como JSON en stdout |
| `--markdown <archivo>` | Escribe además un reporte en Markdown |
| `--min-score <n>` | Sale con código 1 si el Babel Score es menor que n (para CI) |
| `--min-activation <porcentaje>` | Sale con código 1 si algún idioma se activa en menos de ese porcentaje de sus prompts positivos |
| `-v, --verbose` | Lista cada prompt que salió mal |

El resultado completo de la última corrida también se guarda en `.skillbabel/last-run.json`. skillbabel agrega un `.skillbabel/.gitignore` para que ese archivo (y la propuesta de `fix`) queden fuera de git.

Códigos de salida: `0` éxito, `1` por debajo de `--min-score` o `--min-activation`, `2` error de uso o de configuración.

### `skillbabel fix <skill-dir>`

Reescribe la `description` para que la skill se active en los idiomas donde falla, y comprueba el resultado con una corrida nueva:

1. Mide la descripción actual, o reutiliza `.skillbabel/last-run.json` si se hizo con la misma descripción, agente, modelo y prompts.
2. Le da a Claude Code la descripción actual y los prompts que fallaron, y le pide una descripción nueva que mantenga el núcleo en inglés y agregue frases de activación cortas en los idiomas que fallaron.
3. Valida la candidata: máximo 1024 caracteres, sin etiquetas XML y sin texto copiado de los prompts de prueba (4 o más palabras seguidas, o 8 o más caracteres en chino, japonés o tailandés). Si no, la descripción podría memorizarse el examen.
4. Vuelve a correr todos los prompts. La candidata se acepta solo si sube la activación en los idiomas no ingleses, el inglés no empeora y las falsas activaciones no aumentan. Si falla, los motivos vuelven a Claude para el siguiente intento, hasta 3 intentos.

Por defecto `fix` es una simulación: muestra un diff por palabras y los puntajes de antes y después, y guarda la descripción aceptada en `.skillbabel/fix-proposal.json`. Corre el mismo comando con `--write` para aplicarla al `SKILL.md` sin correr nada de nuevo. Solo cambia el valor de `description`; el resto del archivo queda idéntico, byte por byte.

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

| Opción | Descripción |
|---|---|
| `--write` | Escribe la descripción aceptada en `SKILL.md` |
| `--attempts <n>` | Candidatas a probar, de 1 a 3 (por defecto 3) |
| `--writer-model <modelo>` | Modelo que usa Claude Code para escribir las descripciones |
| `--fresh` | Ignora la línea base y la propuesta guardadas, y mide de nuevo |
| `-v, --verbose` | Muestra cada descripción candidata |
| `--agent`, `--langs`, `--trials`, `--concurrency`, `--timeout`, `--model`, `-y` | Igual que en `test` |

Códigos de salida: `0` se encontró una descripción mejor (o no había nada que arreglar), `1` ninguna candidata pasó, `2` error de uso o de configuración.

La candidata se evalúa con los mismos prompts que vio quien la escribió, así que el puntaje después de `fix` es optimista. Para una verificación independiente, haz commit de tu `tests.json`, genera prompts nuevos con `skillbabel init <skill-dir> --force` y vuelve a correr `test`.

### `skillbabel badge <skill-dir>`

Imprime el Markdown de un badge de [shields.io](https://shields.io) con el Babel Score de la última corrida de `test`, para el README de tu skill:

```bash
$ skillbabel badge examples/commit-helper
![babel score 87](https://img.shields.io/badge/%F0%9F%8C%8D%20babel%20score-87-green)
```

El color va de rojo (menos de 30) pasando por naranja, amarillo y verde amarillento hasta verde (80 o más) y verde brillante (90 o más). `--link <url>` convierte el badge en un enlace. Si el `SKILL.md` cambió desde la última corrida, `badge` te avisa que vuelvas a correr `test`.

## GitHub Action

Corre skillbabel en cada pull request y hazlo fallar cuando el Babel Score baje de un umbral. Antes, genera `tests.json` localmente con `skillbabel init` y súbelo al repositorio: la action solo corre las pruebas, así los resultados se pueden comparar entre corridas.

```yaml
name: skillbabel
on: pull_request

jobs:
  babel:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: OWNER/skillbabel@v1   # reemplaza OWNER por el dueño del repositorio
        id: babel
        with:
          skill-dir: skills/commit-helper
          langs: en,es,zh,ja
          min-score: 80
          min-activation: 60
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Agrega tu API key de Anthropic como secret del repositorio con el nombre `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions). Con una suscripción de Claude puedes pasar `claude-code-oauth-token` en su lugar (créalo con `claude setup-token`). La action instala Claude Code en runners Linux y macOS si no está; en Windows, instálalo en un paso anterior.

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
| `claude-code-oauth-token` | Token de suscripción, como alternativa a la key |
| `claude-code-version` | Versión a instalar si falta: un número, `stable` (por defecto) o `latest` |

Outputs: `babel-score`, `badge` (Markdown) y `report` (ruta al reporte JSON). El reporte completo en Markdown también aparece en el resumen del job.

**Costo.** Cada prompt es una sesión corta de Claude Code que se cobra a tu API key. Según nuestras corridas: los 59 prompts por defecto cuestan aproximadamente **entre $1.50 y $2.50 con el modelo por defecto** (Opus 5.5) y **menos de $0.15 con `model: haiku`**. Multiplica por `trials`. Los prompts que activan la skill se cortan antes y cuestan menos que los que no. Son estimaciones; revisa tu consumo en la Anthropic Console.

## El Babel Score

```
Babel Score = activación promedio en idiomas no ingleses ÷ activación en inglés × 100   (tope de 100)
```

Responde a "¿cuánto de tu activación en inglés sobrevive en otros idiomas?". Es relativo al inglés a propósito: si la descripción falla en inglés, hay que arreglar eso primero. Por eso, si la activación en inglés es 0, el puntaje no se calcula y skillbabel te lo indica.

Como es relativo y tiene tope de 100, una base en inglés débil puede dar 100 igual: 33% en inglés y 50% en español dan un puntaje perfecto. En CI, combina `--min-score` con `--min-activation`, que exige que cada idioma alcance por sí solo un mínimo de activaciones.

El reporte también muestra el porcentaje de **falsas activaciones** en los prompts negativos (cuanto más bajo, mejor) y cualquier **otra skill** que el agente activó en lugar de la tuya.

## Cómo funciona (Claude Code)

Cada corrida ocurre en un directorio temporal nuevo que solo contiene una copia de tu skill en `.claude/skills/<name>/`. skillbabel inicia Claude Code en modo headless y lee su salida JSON en streaming:

```
claude -p --output-format stream-json --verbose --no-session-persistence
       --setting-sources project --strict-mcp-config
       --permission-mode dontAsk --allowedTools Skill,Read,Glob,Grep
       --disallowedTools Bash,PowerShell,Write,Edit,NotebookEdit,Task,WebFetch,WebSearch,...
```

- El prompt se envía por stdin, así llega intacto en cualquier escritura (CJK, árabe, devanagari).
- Una corrida cuenta como **activada** cuando el agente llama a la herramienta `Skill` con el nombre de tu skill o lee su `SKILL.md`. El proceso se corta en ese momento, así que no se gastan tokens en hacer la tarea.
- También se corta si otra skill toma el control, o tras 4 llamadas a herramientas sin la skill, porque Claude Code invoca las skills antes de hacer otra cosa.
- Se bloquean las herramientas que escriben archivos, ejecutan comandos, acceden a la red o lanzan otros agentes.
- Si Claude Code reporta una falla (API saturada, límite de uso, sesión no iniciada), esa corrida se excluye de los porcentajes y se muestra como error. Si las primeras 4 corridas fallan todas, skillbabel se detiene.

### Aislamiento y sus límites

- **Tus skills y plugins globales quedan fuera.** `--setting-sources project` hace que Claude Code ignore `~/.claude/skills`, la configuración de usuario y los plugins que habilitaste, y tu sesión sigue funcionando normalmente. Solo quedan tu skill y las skills que trae Claude Code de fábrica. Esas las tiene cualquier usuario de Claude Code, así que son competencia realista; si alguna gana, el reporte la muestra en "Other skills".
- También se ignora el modelo que configuraste a nivel de usuario: las corridas usan el modelo por defecto de Claude Code, salvo que pases `--model`.
- La configuración administrada por tu organización (políticas enterprise) sigue aplicando.
- Bloquear la ejecución de comandos cambia un poco el comportamiento. Por ejemplo, un modelo puede intentar correr `git diff` primero, fallar y responder sin consultar la skill. Los modelos más chicos lo hacen más seguido. Usa `--trials` para promediarlo.
- Claude Code busca archivos `CLAUDE.md` en las carpetas superiores del directorio de trabajo. El sandbox vive en la carpeta temporal del sistema, así que un `CLAUDE.md` por encima de ella se cargaría.

## Preguntas frecuentes

**¿Cuánto cuesta?** Cada corrida es una sesión corta de Claude Code. Las corridas positivas se cortan en cuanto la skill se activa. Como referencia: con el modelo por defecto (Opus 5.5), `init` para 10 idiomas costó unos $0.22 y 23 corridas de `test` reportaron unos $0.48 (las corridas cortadas antes no reportan su costo, así que el total real es algo mayor). Con `--model haiku` es mucho más barato. `fix` abre hasta 4 corridas completas (línea base más 3 intentos; la línea base se omite si se puede reutilizar la última corrida de `test`) y hasta 3 llamadas cortas para escribir descripciones, que cuestan entre $0.03 y $0.05 cada una con el modelo por defecto. Si usas una suscripción de Claude, las corridas cuentan para tus límites de uso.

**¿Qué datos se envían?** Tu `SKILL.md` y los prompts de prueba van a Anthropic a través de tu propio Claude Code, igual que cuando usas Claude Code tú mismo. skillbabel no tiene servidor y no recolecta nada.

**¿Por qué cambian los resultados entre corridas?** Los modelos no son deterministas. Usa `--trials 3` o más cuando quieras comparar números.

## Desarrollo

```bash
npm install
npm test          # vitest
npm run lint      # biome
npm run typecheck
npm run build     # tsup → dist/ (el paquete de npm)
npm run build:action  # tsup → action/dist/index.mjs (súbelo al repo; el CI verifica que esté al día)
```

Para agregar un agente, implementa la interfaz `AgentRunner` (`src/runners/types.ts`) en un archivo y regístralo en `src/runners/index.ts`. Los tests unitarios usan `MockRunner` y un ejecutable `claude` falso, así que nunca llaman a un agente real.

## Licencia

MIT
