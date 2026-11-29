package nl.staninna.splititer.ui.components

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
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
fun ReceiptPhoto(container: AppContainer, uuid: String, modifier: Modifier = Modifier, crop: Boolean = false) {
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
            )
        }
    }
}
