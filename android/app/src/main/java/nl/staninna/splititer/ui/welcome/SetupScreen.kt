package nl.staninna.splititer.ui.welcome

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.data.Me
import nl.staninna.splititer.data.SetupRequest
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.userMessage

/** Which field a setup error belongs to, so it shows under that field. */
private enum class Field { EMAIL, ALIAS, PASSWORD, OTHER }

/**
 * The account has no password yet: before anything else the person chooses a sign-in name (an
 * email, a username or both) and a password. An email an admin set shows here, read-only. Nothing
 * else of the app opens until the server says setup is done.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SetupScreen(container: AppContainer, me: Me) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val adminEmail = me.email
    var email by rememberSaveable { mutableStateOf("") }
    var alias by rememberSaveable { mutableStateOf(me.alias.orEmpty()) }
    var password by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<Pair<Field, String>?>(null) }

    fun errorOn(field: Field) = error?.takeIf { it.first == field }?.second

    fun save() {
        if (adminEmail == null && email.isBlank() && alias.isBlank()) {
            error = Field.ALIAS to resources.getString(R.string.setup_need_name)
            return
        }
        if (password.length < 8) {
            error = Field.PASSWORD to resources.getString(R.string.password_too_short)
            return
        }
        busy = true
        error = null
        scope.launch {
            val request = SetupRequest(email = if (adminEmail == null) email.trim().ifEmpty { null } else null, alias = alias.trim(), password = password)
            container.finishSetup(request).onFailure { e ->
                val code = (e as? HttpError)?.code
                error = when (code) {
                    "invalid_email" -> Field.EMAIL to resources.getString(R.string.admin_email_invalid)
                    "email_taken" -> Field.EMAIL to resources.getString(R.string.admin_email_taken)
                    "invalid_alias" -> Field.ALIAS to resources.getString(R.string.alias_invalid)
                    "alias_taken" -> Field.ALIAS to resources.getString(R.string.alias_taken)
                    "name_required" -> Field.ALIAS to resources.getString(R.string.setup_need_name)
                    "invalid_password" -> Field.PASSWORD to resources.getString(R.string.password_too_short)
                    else -> Field.OTHER to e.userMessage(context)
                }
            }
            busy = false
        }
    }

    Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp).testTag("setup_screen"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        ) {
            WelcomeArt(Modifier.padding(top = 16.dp))
            Text(stringResource(R.string.setup_title), style = MaterialTheme.typography.displaySmallEmphasized, textAlign = TextAlign.Center)
            Text(
                stringResource(R.string.setup_text, me.name),
                style = MaterialTheme.typography.bodyLarge,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            errorOn(Field.OTHER)?.let { Notice(Icons.Outlined.ErrorOutline, it, error = true) }
            FormCard {
                if (adminEmail != null) {
                    OutlinedTextField(
                        value = adminEmail,
                        onValueChange = {},
                        readOnly = true,
                        label = { Text(stringResource(R.string.login_email)) },
                        leadingIcon = { Icon(Icons.Outlined.Email, null) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("setup_email"),
                    )
                } else {
                    OutlinedTextField(
                        value = email,
                        onValueChange = {
                            email = it
                            error = null
                        },
                        label = { Text(stringResource(R.string.setup_email)) },
                        leadingIcon = { Icon(Icons.Outlined.Email, null) },
                        isError = errorOn(Field.EMAIL) != null,
                        supportingText = errorOn(Field.EMAIL)?.let { { Text(it) } },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("setup_email"),
                    )
                }
                OutlinedTextField(
                    value = alias,
                    onValueChange = {
                        alias = it.take(32)
                        error = null
                    },
                    label = { Text(stringResource(if (adminEmail != null) R.string.alias else R.string.setup_alias)) },
                    leadingIcon = { Icon(Icons.Outlined.Person, null) },
                    isError = errorOn(Field.ALIAS) != null,
                    supportingText = { Text(errorOn(Field.ALIAS) ?: stringResource(R.string.alias_rule)) },
                    keyboardOptions = KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Ascii,
                        imeAction = ImeAction.Next,
                    ),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("setup_alias"),
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = {
                        password = it
                        error = null
                    },
                    label = { Text(stringResource(R.string.login_password)) },
                    leadingIcon = { Icon(Icons.Outlined.Lock, null) },
                    isError = errorOn(Field.PASSWORD) != null,
                    supportingText = { Text(errorOn(Field.PASSWORD) ?: stringResource(R.string.password_rule)) },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { save() }),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("setup_password"),
                )
            }
            if (busy) {
                ContainedLoadingIndicator()
            } else {
                Button(
                    onClick = ::save,
                    enabled = password.isNotEmpty(),
                    shapes = ButtonDefaults.shapes(),
                    contentPadding = ButtonDefaults.contentPaddingFor(ButtonDefaults.MediumContainerHeight),
                    modifier = Modifier.fillMaxWidth().heightIn(min = ButtonDefaults.MediumContainerHeight).testTag("setup_button"),
                ) { Text(stringResource(R.string.setup_button), style = ButtonDefaults.textStyleFor(ButtonDefaults.MediumContainerHeight)) }
            }
            TextButton(
                onClick = { scope.launch { container.logout() } },
                enabled = !busy,
                shapes = ButtonDefaults.shapes(),
                modifier = Modifier.testTag("setup_sign_out"),
            ) { Text(stringResource(R.string.sign_out)) }
        }
    }
}
