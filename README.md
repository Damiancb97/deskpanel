# DeskPanel

Usa un móvil Android viejo como panel junto al PC: consumo de **Claude Code**, **Codex** y **Antigravity**, control del reproductor (Spotify u otro) y botones de **Discord** (silenciar/ensordecer). La pantalla del móvil se apaga sola al apagar el PC y se enciende cuando vuelve.

```
pc-agent/     Agente Node.js para Windows (lee los datos y sirve un WebSocket en la red local)
android-app/  App Android (Kotlin + Jetpack Compose)
```

## 1. PC

Necesita Node.js 22.15 o superior.

```powershell
cd pc-agent
npm install
npm run once     # prueba: imprime los datos que recoge
npm start        # arranca el agente (muestra IP y token)
```

En el primer arranque se crea `pc-agent/config.json`:

| Clave | Qué hace |
|---|---|
| `port` / `token` | Puerto y contraseña que pide la app |
| `discord.clientId` / `discord.clientSecret` | Tu aplicación de Discord para controlar silencio/ensordecer por RPC y ver el estado real (ver abajo) |
| `discord.mute` / `discord.deafen` | Solo si no hay aplicación de Discord: atajos que pulsa el agente. Pon los mismos en Discord → Ajustes → Atajos de teclado |
| `claude.useOAuthUsage` | `false` (por defecto) = muestra los tokens contados en los logs locales, sin usar tu login. `true` = pide a Anthropic el % real de tu plan y la hora de reinicio con el login de Claude Code (ver el aviso de abajo) |
| `claude.fiveHourTokenBudget` / `weeklyTokenBudget` | Opcional: tokens de referencia para dibujar una barra con la estimación local |

Arranque automático y regla de firewall (en PowerShell como administrador):

```powershell
.\pc-agent\install-autostart.ps1
```

### Discord

1. En https://discord.com/developers/applications crea una aplicación (p. ej. `DeskPanel`).
2. En **OAuth2** copia el **Client ID**, genera el **Client Secret** y añade el redirect `http://localhost`.
3. Ponlos en `discord.clientId` y `discord.clientSecret` de `config.json` y reinicia el agente.
4. Discord muestra una ventana para autorizar la aplicación. El permiso se guarda en `pc-agent/discord-token.json` (fuera de git) y se renueva solo.

Los botones del móvil se ponen en rojo cuando estás silenciado o ensordecido, también si lo cambias desde el PC.

### % real de Claude (opcional)

Con `claude.useOAuthUsage: true` el agente lee el login de Claude Code de `~/.claude/.credentials.json` y consulta con él un endpoint **no documentado** de Anthropic. Si el token de acceso ha caducado, lo renueva y lo guarda en ese mismo archivo. El login solo se envía a Anthropic.

> **Aviso:** según las [normas de Anthropic](https://code.claude.com/docs/en/legal-and-compliance), ese login está pensado para Claude Code y sus propias aplicaciones, y pueden tomar medidas sin previo aviso. Por eso viene desactivado: actívalo solo si lo has leído y asumes el riesgo. DeskPanel no está afiliado a Anthropic.

La sesión tiene una fecha límite que las renovaciones no alargan. Si el panel vuelve a mostrar tokens en vez del %, inicia sesión otra vez con `claude auth login`.

### De dónde salen los datos
- **Claude**: tokens contados en `~/.claude/projects/**/*.jsonl`. Con `useOAuthUsage` activado, % real de las ventanas de 5 h y semanal desde el servicio de uso de Anthropic, con el login de Claude Code.
- **Codex**: lo pregunta al propio Codex (`codex app-server`, `account/rateLimits/read`), que gestiona su login. Usa el `codex.exe` de la app de escritorio si está abierta o el `codex` del PATH. Si no hay ninguno, usa el último `rate_limits` de `~/.codex/sessions`.
- **Antigravity**: `RetrieveUserQuotaSummary` de su servidor local, con el puerto y el token CSRF de `~/.gemini/antigravity/daemon/hub_*.json`. Cada grupo de modelos (Gemini, Claude/GPT…) tiene un límite de 5 h y otro semanal, cada uno con su % y su hora de reinicio. Con versiones antiguas usa la cuota por modelo de `GetUserStatus`. Solo funciona con Antigravity abierto.
- **Reproductor**: controles multimedia de Windows (título, carátula, play/pausa/siguiente). Si Spotify está abierto se usa ese; si no, la sesión activa. El deslizador de volumen cambia el volumen de esa app en el mezclador de Windows, no el volumen general.
- **Baterías** (arriba, junto a la hora): ratón y auriculares Logitech desde el websocket local de G HUB (`ws://127.0.0.1:9010`). Solo con G HUB abierto. Un rayo indica que está cargando; el color cambia a naranja por debajo del 30 % y a rojo por debajo del 15 %. Los teclados Keychron conectados con el receptor Keychron Link (2,4 GHz) no exponen su batería al PC de forma documentada, así que no aparecen.

## 2. Móvil

1. Instala Android Studio, abre `android-app/` y deja que sincronice Gradle. Para compilar desde la terminal necesitas un JDK 17 o 21 en `JAVA_HOME` o en el PATH.
2. En el móvil activa *Opciones de desarrollador → Depuración inalámbrica* y vincúlalo desde Android Studio (*Pair devices using Wi-Fi*).
3. Ejecuta la app. En la pantalla de configuración pon la IP, el puerto y el token, y activa los tres permisos:
   - **Administrador del dispositivo**: apagar la pantalla.
   - **Mostrar sobre otras apps**: volver a encender la pantalla y traer el panel delante.
   - **Sin optimización de batería**.
4. Ajustes del móvil recomendados:
   - *Batería → Protección de batería* (límite al 85 %), porque va a estar siempre enchufado.
   - *Pantalla de bloqueo → Tipo de bloqueo: Deslizar o Ninguno*, para que el panel aparezca sin desbloquear.
   - Tiempo de espera de pantalla: el que quieras. La app mantiene la pantalla encendida mientras el PC esté conectado.

Para volver a la configuración, mantén pulsado el reloj.

## Cómo funciona el standby
- Mientras el WebSocket está conectado, la app mantiene la pantalla encendida.
- Si el PC desaparece (apagado o suspendido), la app lo detecta con un ping cada 10 s y apaga la pantalla pasado el tiempo configurado (30 s por defecto, 5 s si el agente se cierra con un aviso).
- La app sigue intentando reconectar. Mientras el móvil carga, Android no lo pone en modo Doze. Cuando el PC vuelve, enciende la pantalla y muestra el panel.

## Licencia

[MIT](LICENSE)
