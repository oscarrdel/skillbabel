# skillbabel

**Tu skill de agente funciona en inglés. ¿Funciona en español?**

Los agentes deciden si activan una [Agent Skill](https://agentskills.io) leyendo solo el `name` y la `description` del frontmatter de su `SKILL.md`. Casi todas las descripciones están en inglés, así que quien escribe en español, chino o japonés muchas veces nunca logra que la skill se active.

skillbabel mide la activación de una skill **por idioma** y la resume en un número: el **Babel Score**.

> Estado: en desarrollo (fase 1). La medición funciona con Claude Code. `fix`, la GitHub Action, el badge y más agentes vienen después.

[Read in English](README.md)

## Inicio rápido

Requisitos: Node.js 20+ y [Claude Code](https://docs.claude.com/en/docs/claude-code) instalado y con sesión iniciada (`claude` en el PATH). No necesitas otra API key: skillbabel usa tu propio Claude Code.

```bash
# Desde el código fuente hasta la primera versión en npm
git clone <este repo> && cd skillbabel
npm install && npm run build

# 1. Genera prompts de prueba en 10 idiomas (editables; versiónalos)
node dist/cli.js init examples/commit-helper

# 2. Córrelos contra Claude Code y obtén el reporte
node dist/cli.js test examples/commit-helper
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
| `-v, --verbose` | Lista cada prompt que salió mal |

El resultado completo de la última corrida también se guarda en `.skillbabel/last-run.json`, que queda fuera de git.

Códigos de salida: `0` éxito, `1` Babel Score por debajo de `--min-score`, `2` error de uso o de configuración.

## El Babel Score

```
Babel Score = activación promedio en idiomas no ingleses ÷ activación en inglés × 100   (tope de 100)
```

Responde a "¿cuánto de tu activación en inglés sobrevive en otros idiomas?". Es relativo al inglés a propósito: si la descripción falla en inglés, hay que arreglar eso primero. Por eso, si la activación en inglés es 0, el puntaje no se calcula y skillbabel te lo indica.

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

**¿Cuánto cuesta?** Cada corrida es una sesión corta de Claude Code. Las corridas positivas se cortan en cuanto la skill se activa. Como referencia: con el modelo por defecto (Opus 5.5), `init` para 10 idiomas costó unos $0.22 y 23 corridas de `test` reportaron unos $0.48 (las corridas cortadas antes no reportan su costo, así que el total real es algo mayor). Con `--model haiku` es mucho más barato. Si usas una suscripción de Claude, las corridas cuentan para tus límites de uso.

**¿Qué datos se envían?** Tu `SKILL.md` y los prompts de prueba van a Anthropic a través de tu propio Claude Code, igual que cuando usas Claude Code tú mismo. skillbabel no tiene servidor y no recolecta nada.

**¿Por qué cambian los resultados entre corridas?** Los modelos no son deterministas. Usa `--trials 3` o más cuando quieras comparar números.

## Desarrollo

```bash
npm install
npm test          # vitest
npm run lint      # biome
npm run typecheck
npm run build     # tsup → dist/
```

Para agregar un agente, implementa la interfaz `AgentRunner` (`src/runners/types.ts`) en un archivo y regístralo en `src/runners/index.ts`. Los tests unitarios usan `MockRunner` y un ejecutable `claude` falso, así que nunca llaman a un agente real.

## Licencia

MIT
