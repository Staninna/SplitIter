package nl.staninna.splititer.data

import android.app.Activity
import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.LocaleList
import androidx.core.content.edit
import java.util.Locale

/**
 * The app language. The user's SplitIter setting wins, then the phone's language. Android 13 and
 * later keep it as the per-app language (also in system settings); older versions get it from a
 * preference applied in [wrap].
 */
object AppLocale {
    private const val PREFS = "locale"
    private const val KEY = "tag"

    /** "en", "nl", or null for the phone's language. */
    fun current(context: Context): String? =
        if (Build.VERSION.SDK_INT >= 33) {
            context.getSystemService(LocaleManager::class.java).applicationLocales.takeIf { !it.isEmpty }?.get(0)?.language
        } else {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        }

    /**
     * Switches the language. On Android 13 and later the activity handles the locale change itself
     * (`configChanges` in the manifest) and Compose redraws in place, so nothing flickers; older
     * versions recreate the activity.
     */
    fun set(activity: Activity?, context: Context, tag: String?) {
        if (current(context) == tag) return
        if (Build.VERSION.SDK_INT >= 33) {
            context.getSystemService(LocaleManager::class.java).applicationLocales =
                if (tag == null) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(tag)
        } else {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putString(KEY, tag) }
            activity?.recreate()
        }
    }

    /** For Android 12 and older: the activity's context in the chosen language. */
    fun wrap(base: Context): Context {
        if (Build.VERSION.SDK_INT >= 33) return base
        val tag = base.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return base
        val locale = Locale.forLanguageTag(tag)
        Locale.setDefault(locale)
        val config = Configuration(base.resources.configuration)
        config.setLocales(LocaleList(locale))
        return base.createConfigurationContext(config)
    }
}
