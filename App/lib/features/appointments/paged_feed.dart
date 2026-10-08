import 'package:flutter/foundation.dart';

import '../../core/network/api_exception.dart';
import 'appointment_models.dart';

enum FeedState { loading, ready, error }

/// Loads one page at a time from the API and appends (pull-to-refresh starts again at page 1). A failed "load more" keeps
/// the items already on screen and reports the error separately, so a flaky connection never wipes a list the user is reading.
class PagedFeed<T> extends ChangeNotifier {
  PagedFeed(this._fetch, {DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;
  final Future<PageResult<T>> Function(int page) _fetch;
  final DateTime Function() _clock;

  final List<T> items = [];
  FeedState state = FeedState.loading;
  Object? error;
  Object? moreError;
  bool loadingMore = false;
  int _page = 0;
  bool hasMore = false;
  int total = 0;
  int _generation = 0; // a refresh invalidates any response still in flight
  DateTime? _loadedAt;

  /// App resume / returning to the screen: reload only if what is shown is older than [maxAge]. The items stay on screen
  /// while the new copy loads (no skeleton), and a failure keeps them.
  Future<void> refreshIfStale([
    Duration maxAge = const Duration(minutes: 1),
  ]) async {
    final at = _loadedAt;
    if (state != FeedState.ready || at == null) return;
    if (_clock().difference(at) < maxAge) return;
    await refresh();
  }

  Future<void> refresh() async {
    final gen = ++_generation;
    if (items.isEmpty) {
      state = FeedState.loading;
      notifyListeners();
    }
    try {
      final first = await _fetch(1);
      if (gen != _generation) return;
      items
        ..clear()
        ..addAll(first.items);
      _page = first.page;
      hasMore = first.hasMore;
      total = first.total;
      error = null;
      moreError = null;
      _loadedAt = _clock();
      state = FeedState.ready;
    } on ApiException catch (e) {
      if (gen != _generation) return;
      // Keep what is on screen on a refresh failure; show the error view only if there is nothing to show.
      error = e;
      state = items.isEmpty ? FeedState.error : FeedState.ready;
      moreError = items.isEmpty ? null : e;
    }
    notifyListeners();
  }

  Future<void> loadMore() async {
    if (!hasMore || loadingMore || state != FeedState.ready) return;
    final gen = _generation;
    loadingMore = true;
    moreError = null;
    notifyListeners();
    try {
      final next = await _fetch(_page + 1);
      if (gen != _generation) return;
      items.addAll(next.items);
      _page = next.page;
      hasMore = next.hasMore;
      total = next.total;
    } on ApiException catch (e) {
      if (gen != _generation) return;
      moreError = e;
    } finally {
      if (gen == _generation) {
        loadingMore = false;
        notifyListeners();
      }
    }
  }
}
