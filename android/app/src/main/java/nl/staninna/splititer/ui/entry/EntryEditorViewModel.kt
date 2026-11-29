package nl.staninna.splititer.ui.entry

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.data.Category
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.Member
import nl.staninna.splititer.domain.EntryForm
import nl.staninna.splititer.domain.FormError
import nl.staninna.splititer.ui.EditorMode
import java.time.LocalDate
import java.util.UUID

/** The rule part of the editor, for recurring rules. */
data class Schedule(
    val mode: String = "confirm",
    val every: String = "month",
    val interval: String = "1",
    val end: String? = null,
)

class EntryEditorViewModel(
    private val container: AppContainer,
    private val ledgerId: String,
    private val entryId: String?,
    private val ruleId: String?,
    initialKind: String,
    val mode: EditorMode,
) : ViewModel() {
    private val _ledger = MutableStateFlow<LedgerState?>(null)
    val ledger: StateFlow<LedgerState?> = _ledger.asStateFlow()

    private val _form = MutableStateFlow(EntryForm(kind = initialKind, date = LocalDate.now().toString()))
    val form: StateFlow<EntryForm> = _form.asStateFlow()

    private val _schedule = MutableStateFlow(Schedule())
    val schedule: StateFlow<Schedule> = _schedule.asStateFlow()

    /** Categories added while editing, shown before the server has them. */
    private val _extraCategories = MutableStateFlow<List<Category>>(emptyList())
    val extraCategories: StateFlow<List<Category>> = _extraCategories.asStateFlow()

    private val _errors = MutableStateFlow<List<FormError>>(emptyList())
    val errors: StateFlow<List<FormError>> = _errors.asStateFlow()

    private val _rateLoading = MutableStateFlow(false)
    val rateLoading: StateFlow<Boolean> = _rateLoading.asStateFlow()

    /** A photo picked here that isn't saved with an entry yet; removed again on cancel. */
    private var newPhoto: String? = null
    private var rateTyped = false
    private var rateJob: Job? = null

    val isNew: Boolean get() = if (mode == EditorMode.RULE) ruleId == null else entryId == null

    init {
        viewModelScope.launch {
            val state = container.ledger(ledgerId).filterNotNull().first()
            _ledger.value = state
            val existingEntry = entryId?.let { id -> state.entries.firstOrNull { it.id == id } }
            val existingRule = ruleId?.let { id -> state.rules.firstOrNull { it.id == id } }
            when {
                existingEntry != null -> {
                    _form.value = EntryForm.of(existingEntry.toEntry())
                    rateTyped = true
                }
                existingRule != null -> {
                    _form.value = EntryForm.of(existingRule.template.copy(date = existingRule.start))
                    _schedule.value = Schedule(existingRule.mode, existingRule.every, existingRule.interval.toString(), existingRule.end)
                    rateTyped = true
                }
                else -> {
                    val active = state.members.filter { !it.left }.map { it.id }
                    val me = state.me ?: active.firstOrNull()
                    _form.update {
                        it.copy(
                            currency = state.currency,
                            payers = listOfNotNull(me),
                            participants = active,
                            from = me,
                            to = active.firstOrNull { m -> m != me },
                        )
                    }
                }
            }
        }
    }

    /** Members an entry can name: active ones, plus whoever the edited entry already names. */
    fun members(state: LedgerState): List<Member> {
        val f = _form.value
        val named = (f.payers + f.participants + listOfNotNull(f.from, f.to)).toSet()
        return state.members.filter { !it.left || it.id in named }
    }

    fun edit(change: (EntryForm) -> EntryForm) {
        val before = _form.value
        val after = change(before)
        _form.value = after
        if (_errors.value.isNotEmpty()) _errors.value = after.build(_ledger.value?.currency ?: after.currency).second
        if (after.currency != before.currency || after.date != before.date) fetchRate()
    }

    fun typeRate(text: String) {
        rateTyped = true
        edit { it.copy(rate = text) }
    }

    fun setKind(kind: String) = edit { f ->
        val transfer = kind == "transfer" || kind == "payment"
        if (transfer && !f.isTransfer) {
            val from = f.payers.firstOrNull() ?: f.from
            f.copy(kind = kind, from = from, to = f.to ?: f.participants.firstOrNull { it != from })
        } else {
            f.copy(kind = kind)
        }
    }

    fun setSchedule(change: (Schedule) -> Schedule) {
        _schedule.update(change)
    }

    /** Pre-fills the rate from the server's ECB rates, unless the user typed one. */
    private fun fetchRate() {
        val state = _ledger.value ?: return
        val f = _form.value
        if (f.currency == state.currency) {
            _form.update { it.copy(rate = "") }
            return
        }
        if (rateTyped) return
        rateJob?.cancel()
        rateJob = viewModelScope.launch {
            _rateLoading.value = true
            val rate = container.online { it.rate(f.currency, state.currency, f.date.ifBlank { null }) }.getOrNull()
            if (rate != null && !rateTyped) _form.update { it.copy(rate = rate.rate) }
            _rateLoading.value = false
        }
    }

    fun addCategory(name: String, emoji: String) {
        val category = Category(UUID.randomUUID().toString(), name.trim().take(40), emoji.trim().ifBlank { "🏷️" }.take(16))
        _extraCategories.update { it + category }
        container.scope.launch {
            container.enqueue(ledgerId, Events.CATEGORY_ADDED, Events.categoryAdded(category.id, category.name, category.emoji))
        }
        edit { it.copy(category = category.id) }
    }

    fun importPhoto(uri: Uri, onError: () -> Unit) {
        viewModelScope.launch {
            val uuid = runCatching { container.photos.import(uri) }.getOrNull()
            if (uuid == null) {
                onError()
                return@launch
            }
            newPhoto?.let { container.photos.discard(it) }
            newPhoto = uuid
            edit { it.copy(photo = uuid) }
        }
    }

    fun removePhoto() {
        newPhoto?.let { container.photos.discard(it) }
        newPhoto = null
        edit { it.copy(photo = null) }
    }

    /** Queues the entry or rule. Returns false and shows what is missing when it can't. */
    fun save(): Boolean {
        val state = _ledger.value ?: return false
        val f = _form.value
        val (entry, errors) = f.build(state.currency)
        val schedule = _schedule.value
        val interval = schedule.interval.trim().toIntOrNull()?.takeIf { it in 1..120 }
        if (entry == null || (mode == EditorMode.RULE && interval == null)) {
            _errors.value = errors
            return false
        }
        val photo = newPhoto?.takeIf { it == entry.photo }
        // The app's scope, not the screen's: the editor closes right away.
        container.scope.launch {
            if (mode == EditorMode.RULE) {
                val id = ruleId ?: UUID.randomUUID().toString()
                val type = if (ruleId == null) Events.RULE_CREATED else Events.RULE_UPDATED
                container.enqueue(
                    ledgerId, type,
                    Events.rule(id, schedule.mode, schedule.every, interval!!, entry.date, schedule.end?.takeIf { it >= entry.date }, entry),
                    photo,
                )
            } else {
                val id = entryId ?: UUID.randomUUID().toString()
                val type = if (entryId == null) Events.ENTRY_CREATED else Events.ENTRY_REVISED
                container.enqueue(ledgerId, type, Events.entry(id, entry), photo)
            }
        }
        newPhoto = null
        return true
    }

    override fun onCleared() {
        // Cancelled: a photo picked for this entry has no use any more.
        newPhoto?.let { container.photos.discard(it) }
    }
}
