package nl.staninna.splititer.ui.components

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R

private sealed interface PhotoState {
    data object Loading : PhotoState
    data object Missing : PhotoState
    data class Shown(val image: ImageBitmap) : PhotoState
}

/** A receipt photo from the outbox, the cache or the server. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ReceiptPhoto(container: AppContainer, uuid: String, modifier: Modifier = Modifier, crop: Boolean = false, fill: Boolean = false) {
    val state by produceState<PhotoState>(PhotoState.Loading, uuid) {
        val bytes = runCatching { container.photos.load(uuid, container.api()) }.getOrNull()
        val bitmap = bytes?.let { withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(it, 0, it.size) } }
        value = if (bitmap == null) PhotoState.Missing else PhotoState.Shown(bitmap.asImageBitmap())
    }
    Box(modifier.clip(MaterialTheme.shapes.large), contentAlignment = Alignment.Center) {
        when (val s = state) {
            PhotoState.Loading -> LoadingIndicator()
            PhotoState.Missing -> Text(stringResource(R.string.photo_unavailable), style = MaterialTheme.typography.bodySmall)
            is PhotoState.Shown -> Image(
                s.image,
                contentDescription = stringResource(R.string.receipt_photo),
                contentScale = if (crop) ContentScale.Crop else ContentScale.Fit,
                // Filled, a small photo grows to the box instead of keeping its own size.
                modifier = if (fill) Modifier.fillMaxSize() else Modifier,
            )
        }
    }
}

/** The receipt on its own, as large as the screen allows. A tap anywhere or Back closes it. */
@Composable
fun PhotoViewer(container: AppContainer, uuid: String, onDismiss: () -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color.Black)
                .clickable(onClickLabel = stringResource(R.string.close), onClick = onDismiss)
                .safeDrawingPadding()
                .testTag("photo_viewer"),
            contentAlignment = Alignment.Center,
        ) {
            ReceiptPhoto(container, uuid, Modifier.fillMaxSize(), fill = true)
            IconButton(onClick = onDismiss, modifier = Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                Icon(Icons.Outlined.Close, stringResource(R.string.close), tint = Color.White)
            }
        }
    }
}
