package dev.deskpanel.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.deskpanel.MainActivity
import dev.deskpanel.Prefs
import dev.deskpanel.ScreenController
import kotlinx.coroutines.delay

@Composable
fun SetupScreen(prefs: Prefs, screen: ScreenController, actions: MainActivity.SetupActions, onDone: () -> Unit) {
    var host by remember { mutableStateOf(prefs.host) }
    var port by remember { mutableStateOf(prefs.port.toString()) }
    var token by remember { mutableStateOf(prefs.token) }
    var delaySec by remember { mutableStateOf(prefs.offDelaySec.toString()) }
    // Re-check permission state when coming back from system settings.
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(1000); tick++ } }

    MaterialTheme(colorScheme = darkColorScheme()) {
        Column(
            Modifier.fillMaxSize().background(Color.Black).padding(24.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Configuración de DeskPanel", fontSize = 24.sp, color = Color.White)
            Text(
                "IP y token salen en la consola del agente del PC (y en pc-agent/config.json). " +
                    "Si el PC cambia de IP, la app lo encuentra sola por la red local.",
                color = Color.Gray,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(host, { host = it.trim() }, label = { Text("IP del PC") }, modifier = Modifier.weight(2f))
                OutlinedTextField(
                    port, { port = it.filter(Char::isDigit) }, label = { Text("Puerto") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.weight(1f),
                )
            }
            OutlinedTextField(token, { token = it.trim() }, label = { Text("Token") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(
                delaySec, { delaySec = it.filter(Char::isDigit) },
                label = { Text("Segundos sin PC antes de apagar la pantalla") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth(),
            )

            Text("Permisos", fontSize = 18.sp, color = Color.White, modifier = Modifier.padding(top = 8.dp))
            key(tick) {
                PermissionRow("Apagar la pantalla (administrador del dispositivo)", screen.isAdmin, actions::requestAdmin)
                PermissionRow("Encender la pantalla y traer el panel (mostrar sobre otras apps)", screen.canDrawOverlays, actions::requestOverlay)
                PermissionRow("Sin optimización de batería", actions.ignoringBattery(), actions::requestBattery)
            }

            Button(
                onClick = {
                    prefs.host = host
                    prefs.port = port.toIntOrNull() ?: 8787
                    prefs.token = token
                    prefs.offDelaySec = (delaySec.toIntOrNull() ?: 30).coerceAtLeast(5)
                    onDone()
                },
                enabled = host.isNotBlank() && token.isNotBlank(),
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            ) { Text("Guardar y conectar") }
        }
    }
}

@Composable
private fun PermissionRow(label: String, granted: Boolean, request: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(if (granted) "✓" else "•", color = if (granted) Color(0xFF4ADE80) else Color(0xFFF59E0B), fontSize = 18.sp)
        Spacer(Modifier.width(12.dp))
        Text(label, color = Color.White, modifier = Modifier.weight(1f))
        if (!granted) OutlinedButton(onClick = request) { Text("Activar") }
    }
}
