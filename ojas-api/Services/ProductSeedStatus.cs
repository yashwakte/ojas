namespace OjasApi.Services;

/// <summary>
/// Completes once the startup product seed has finished - both the fresh-install seed and the
/// by-name pass that fills gaps on a live catalogue (Program.cs), whether they succeeded or not.
///
/// The seed runs in the background so a cold start is never held up by it. Anything that replaces
/// the catalogue wholesale - the catalogue tests do - must wait for this, not for the collection to
/// be non-empty: the by-name pass runs after the first products appear, and on a slow machine it
/// re-filed products the test had only just put there.
/// </summary>
public sealed class ProductSeedStatus
{
    private readonly TaskCompletionSource _done = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public Task Completion => _done.Task;

    public void MarkDone() => _done.TrySetResult();
}
