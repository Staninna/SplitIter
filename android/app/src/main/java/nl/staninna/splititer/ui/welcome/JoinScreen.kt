package nl.staninna.splititer.ui.welcome

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.data.InviteInfo
import nl.staninna.splititer.domain.Invite
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.userMessage
import java.io.IOException

private sealed interface JoinState {
    data object Loading : JoinState
    data class Ready(val info: InviteInfo) : JoinState
    /** Used, cancelled, expired, or not a SplitIter link at all. */
    data object Invalid : JoinState
    data class Failed(val message: String) : JoinState
}

/**
 * A pairing link opened on a phone that isn't paired: who sent it and whose account it is, before
 * anything is used, as on the website. Only the button uses the link; a new account then lands on
 * the setup screen by itself. [onBack] goes to the welcome screen.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun JoinScreen(container: AppContainer, invite: Invite, onBack: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    var attempt by remember { mutableIntStateOf(0) }
    var state by remember(invite) { mutableStateOf<JoinState>(JoinState.Loading) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    BackHandler(onBack = onBack)

    fun failure(e: Exception): String = when {
        e is HttpError && e.status == 429 -> resources.getString(R.string.login_rate_limited)
        e is HttpError -> e.userMessage(context)
        else -> resources.getString(R.string.join_offline)
    }

    LaunchedEffect(invite, attempt) {
        state = JoinState.Loading
        state = try {
            JoinState.Ready(container.inviteInfo(invite))
        } catch (e: HttpError) {
            if (e.status == 404 || e.code == "invalid_invite") JoinState.Invalid else JoinState.Failed(failure(e))
        } catch (e: IOException) {
            JoinState.Failed(failure(e))
        } catch (e: IllegalArgumentException) {
            // Not an address OkHttp takes, or an answer that isn't SplitIter's.
            JoinState.Invalid
        }
    }

    fun join() {
        busy = true
        error = null
        scope.launch {
            try {
                // Once paired, this screen goes; the setup screen follows for a new account.
                container.pair(invite, deviceName())
            } catch (e: HttpError) {
                if (e.code == "invalid_invite") state = JoinState.Invalid else error = failure(e)
            } catch (e: IOException) {
                error = failure(e)
            } finally {
                busy = false
            }
        }
    }

    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp).testTag("join_screen"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        ) {
            WelcomeArt(Modifier.padding(top = 16.dp))
            when (val s = state) {
                JoinState.Loading -> ContainedLoadingIndicator()
                is JoinState.Ready -> {
                    val info = s.info
                    val title = when {
                        info.joined -> stringResource(R.string.invite_device_title, info.name)
                        info.invitedBy != null -> stringResource(R.string.invite_title, info.invitedBy)
                        else -> stringResource(R.string.invite_title_nobody)
                    }
                    Text(
                        title,
                        style = MaterialTheme.typography.displaySmallEmphasized,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.testTag("join_title"),
                    )
                    Text(
                        if (info.joined) stringResource(R.string.invite_device_text) else stringResource(R.string.invite_text, info.name),
                        style = MaterialTheme.typography.bodyLarge,
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    error?.let { Notice(Icons.Outlined.ErrorOutline, it, error = true) }
                    if (busy) {
                        ContainedLoadingIndicator()
                    } else {
                        BigButton(
                            stringResource(if (info.joined) R.string.login_button else R.string.join_button),
                            onClick = ::join,
                            tag = "join_button",
                        )
                    }
                }
                JoinState.Invalid -> {
                    Notice(Icons.Outlined.LinkOff, stringResource(R.string.pair_used_link), error = true, modifier = Modifier.testTag("join_invalid"))
                    BigButton(stringResource(R.string.back), onClick = onBack, tag = "join_back")
                }
                is JoinState.Failed -> {
                    Notice(Icons.Outlined.CloudOff, s.message, error = true, modifier = Modifier.testTag("join_failed"))
                    BigButton(stringResource(R.string.retry), onClick = { attempt++ }, tag = "join_retry")
                    TextButton(onClick = onBack, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("join_back")) {
                        Text(stringResource(R.string.back))
                    }
                }
            }
        }
    }
}

/** The one filled action of the page, at the medium size the welcome screen uses. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun BigButton(text: String, onClick: () -> Unit, tag: String) {
    Button(
        onClick = onClick,
        shapes = ButtonDefaults.shapes(),
        contentPadding = ButtonDefaults.contentPaddingFor(ButtonDefaults.MediumContainerHeight),
        modifier = Modifier.fillMaxWidth().heightIn(min = ButtonDefaults.MediumContainerHeight).testTag(tag),
    ) { Text(text, style = ButtonDefaults.textStyleFor(ButtonDefaults.MediumContainerHeight)) }
}
