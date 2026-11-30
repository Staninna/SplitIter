package nl.staninna.splititer.ui.welcome

import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.domain.DEFAULT_SERVER
import nl.staninna.splititer.domain.normalizeServer
import nl.staninna.splititer.domain.parseInvite
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.userMessage

internal fun deviceName(): String =
    listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).distinct().joinToString(" ").take(60)

/** Not paired yet: open or paste a pairing link, or sign in with an email or username and the password. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun WelcomeScreen(container: AppContainer, invite: String?, onInviteUsed: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val signedOut by container.signedOutNotice.collectAsStateWithLifecycle()
    var mode by rememberSaveable { mutableStateOf("link") }
    var link by rememberSaveable { mutableStateOf("") }
    var server by rememberSaveable { mutableStateOf(DEFAULT_SERVER) }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var newPassword by rememberSaveable { mutableStateOf("") }
    val resetLink = mode == "link" && parseInvite(link)?.reset == true
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(invite) {
        if (invite != null) {
            link = invite
            mode = "link"
            onInviteUsed()
        }
    }

    fun run(block: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            try {
                block()
            } catch (e: HttpError) {
                error = when {
                    e.code == "invalid_invite" -> resources.getString(R.string.pair_used_link)
                    e.code == "invalid_reset" -> resources.getString(R.string.reset_used_link)
                    resetLink && e.status == 422 -> resources.getString(R.string.password_too_short)
                    e.code == "invalid_login" || (mode == "email" && e.status == 401) -> resources.getString(R.string.login_invalid)
                    e.status == 429 -> resources.getString(R.string.login_rate_limited)
                    else -> e.userMessage(context)
                }
            } catch (e: java.io.IOException) {
                error = e.userMessage(context)
            } catch (e: IllegalArgumentException) {
                error = resources.getString(R.string.login_bad_server)
            } finally {
                busy = false
            }
        }
    }

    fun pair() {
        val parsed = parseInvite(link)
        if (parsed == null) {
            error = resources.getString(R.string.pair_invalid_link)
            return
        }
        if (parsed.reset) {
            if (newPassword.length < 8) {
                error = resources.getString(R.string.password_too_short)
                return
            }
            run { container.reset(parsed, newPassword, deviceName()) }
        } else {
            run { container.pair(parsed, deviceName()) }
        }
    }

    fun login() {
        val base = normalizeServer(server)
        if (base == null) {
            error = resources.getString(R.string.login_bad_server)
            return
        }
        run { container.login(base, email.trim(), password, deviceName()) }
    }

    Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        ) {
            WelcomeArt(Modifier.padding(top = 16.dp))
            Text(stringResource(R.string.app_name), style = MaterialTheme.typography.displayMediumEmphasized)
            Text(
                stringResource(R.string.welcome_text),
                style = MaterialTheme.typography.bodyLarge,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (signedOut) Notice(Icons.Outlined.LinkOff, stringResource(R.string.welcome_signed_out), error = true)
            ConnectedChoice(
                options = listOf("link" to stringResource(R.string.welcome_mode_link), "email" to stringResource(R.string.welcome_mode_email)),
                selected = mode,
                onSelect = {
                    mode = it
                    error = null
                },
                modifier = Modifier.fillMaxWidth(),
                tagPrefix = "welcome_mode",
            )
            FormCard {
                if (mode == "link") {
                    OutlinedTextField(
                        value = link,
                        onValueChange = {
                            link = it
                            error = null
                        },
                        label = { Text(stringResource(R.string.pair_link_label)) },
                        placeholder = { Text("$DEFAULT_SERVER/invite/…") },
                        leadingIcon = { Icon(Icons.Outlined.Link, null) },
                        isError = error != null && !resetLink,
                        supportingText = error?.takeIf { !resetLink }?.let { { Text(it) } },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = { pair() }),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("pair_link"),
                    )
                    if (resetLink) {
                        // A reset link from an admin: choose a password, then this phone signs in.
                        Text(stringResource(R.string.reset_explain), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                        OutlinedTextField(
                            value = newPassword,
                            onValueChange = {
                                newPassword = it
                                error = null
                            },
                            label = { Text(stringResource(R.string.password_new)) },
                            leadingIcon = { Icon(Icons.Outlined.Lock, null) },
                            isError = error != null,
                            supportingText = { Text(error ?: stringResource(R.string.password_rule)) },
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                            keyboardActions = KeyboardActions(onGo = { pair() }),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().testTag("reset_password"),
                        )
                    }
                } else {
                    OutlinedTextField(
                        value = server,
                        onValueChange = {
                            server = it
                            error = null
                        },
                        label = { Text(stringResource(R.string.login_server)) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("login_server"),
                    )
                    OutlinedTextField(
                        value = email,
                        onValueChange = {
                            email = it
                            error = null
                        },
                        // An email or an alias: one field, the server tells them apart by the @.
                        label = { Text(stringResource(R.string.login_name)) },
                        leadingIcon = { Icon(Icons.Outlined.Email, null) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("login_email"),
                    )
                    OutlinedTextField(
                        value = password,
                        onValueChange = {
                            password = it
                            error = null
                        },
                        label = { Text(stringResource(R.string.login_password)) },
                        leadingIcon = { Icon(Icons.Outlined.Lock, null) },
                        visualTransformation = PasswordVisualTransformation(),
                        isError = error != null,
                        supportingText = error?.let { { Text(it) } },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = { login() }),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("login_password"),
                    )
                }
            }
            if (busy) {
                ContainedLoadingIndicator()
            } else if (mode == "link") {
                Button(
                    onClick = ::pair,
                    enabled = link.isNotBlank() && (!resetLink || newPassword.isNotEmpty()),
                    shapes = ButtonDefaults.shapes(),
                    contentPadding = ButtonDefaults.contentPaddingFor(ButtonDefaults.MediumContainerHeight),
                    modifier = Modifier.fillMaxWidth().heightIn(min = ButtonDefaults.MediumContainerHeight).testTag("pair_button"),
                ) {
                    Text(
                        stringResource(if (resetLink) R.string.reset_button else R.string.pair_button),
                        style = ButtonDefaults.textStyleFor(ButtonDefaults.MediumContainerHeight),
                    )
                }
            } else {
                Button(
                    onClick = ::login,
                    enabled = server.isNotBlank() && email.isNotBlank() && password.isNotEmpty(),
                    shapes = ButtonDefaults.shapes(),
                    contentPadding = ButtonDefaults.contentPaddingFor(ButtonDefaults.MediumContainerHeight),
                    modifier = Modifier.fillMaxWidth().heightIn(min = ButtonDefaults.MediumContainerHeight).testTag("login_button"),
                ) { Text(stringResource(R.string.login_button), style = ButtonDefaults.textStyleFor(ButtonDefaults.MediumContainerHeight)) }
            }
            Text(
                stringResource(if (mode == "link") R.string.welcome_hint else R.string.login_hint),
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 8.dp),
            )
        }
    }
}

/** The app's mark: a euro on a cookie shape with a clover and a sun around it, springing in. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
internal fun WelcomeArt(modifier: Modifier = Modifier) {
    val c = MaterialTheme.colorScheme
    val grow = remember { Animatable(0.6f) }
    val spec = MaterialTheme.motionScheme.slowSpatialSpec<Float>()
    LaunchedEffect(Unit) { grow.animateTo(1f, spec) }
    Box(modifier.size(width = 200.dp, height = 156.dp).graphicsLayer { scaleX = grow.value; scaleY = grow.value }) {
        Box(
            Modifier.align(Alignment.TopStart).offset(x = 8.dp, y = 10.dp).size(52.dp).rotate(-16f)
                .clip(MaterialShapes.Clover4Leaf.toShape()).background(c.tertiaryContainer),
        )
        Box(
            Modifier.align(Alignment.BottomEnd).offset(x = (-6).dp, y = (-4).dp).size(60.dp).rotate(14f)
                .clip(MaterialShapes.Sunny.toShape()).background(c.secondaryContainer),
        )
        Box(Modifier.align(Alignment.TopEnd).offset(x = (-22).dp, y = 8.dp).size(16.dp).clip(CircleShape).background(c.primary))
        Surface(
            shape = MaterialShapes.Cookie9Sided.toShape(),
            color = c.primaryContainer,
            modifier = Modifier.align(Alignment.Center).size(124.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Text("€", style = MaterialTheme.typography.displayLargeEmphasized, color = c.onPrimaryContainer)
            }
        }
    }
}
