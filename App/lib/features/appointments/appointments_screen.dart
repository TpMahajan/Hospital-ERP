import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/widgets/app_widgets.dart';
import '../../core/widgets/resume_refresh.dart';
import 'appointment_models.dart';
import 'appointment_repository.dart';
import 'appointment_widgets.dart';
import 'paged_feed.dart';

/// "My appointments": Upcoming · History · Visits, each its own paged list with pull-to-refresh, a skeleton while it
/// loads, a friendly empty state and an error state with retry. Read-only in Phase 3 (booking and cancelling from the
/// app arrive with the patient portal in Phase 15 — for now the hospital does it, and the app shows the outcome).
class AppointmentsScreen extends StatelessWidget {
  const AppointmentsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('My appointments'),
          bottom: const TabBar(
            tabs: [
              Tab(text: 'Upcoming'),
              Tab(text: 'History'),
              Tab(text: 'Visits'),
            ],
          ),
        ),
        body: const SafeArea(
          child: TabBarView(
            children: [
              _AppointmentsTab(upcoming: true),
              _AppointmentsTab(upcoming: false),
              _VisitsTab(),
            ],
          ),
        ),
      ),
    );
  }
}

class _AppointmentsTab extends StatefulWidget {
  const _AppointmentsTab({required this.upcoming});
  final bool upcoming;

  @override
  State<_AppointmentsTab> createState() => _AppointmentsTabState();
}

class _AppointmentsTabState extends State<_AppointmentsTab>
    with AutomaticKeepAliveClientMixin {
  late final PagedFeed<SelfAppointment> _feed = PagedFeed(
    (page) => context.read<AppointmentRepository>().appointments(
      upcoming: widget.upcoming,
      page: page,
    ),
  )..refresh();

  @override
  bool get wantKeepAlive => true;

  @override
  void dispose() {
    _feed.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return ResumeRefresh(
      onResume: _feed.refreshIfStale,
      child: FeedView<SelfAppointment>(
        feed: _feed,
        errorTitle: 'Could not load your appointments',
        emptyTitle: widget.upcoming
            ? 'No upcoming appointments'
            : 'No past appointments yet',
        emptyMessage: widget.upcoming
            ? 'When the hospital books or confirms an appointment for you, it appears here.'
            : 'Completed, cancelled and missed appointments are listed here.',
        itemBuilder: (context, a) => AppointmentCard(
          key: Key('appt-${a.id}'),
          appointment: a,
          onTap: () => context.push('/appointments/${a.id}'),
        ),
      ),
    );
  }
}

class _VisitsTab extends StatefulWidget {
  const _VisitsTab();

  @override
  State<_VisitsTab> createState() => _VisitsTabState();
}

class _VisitsTabState extends State<_VisitsTab>
    with AutomaticKeepAliveClientMixin {
  late final PagedFeed<VisitSummary> _feed = PagedFeed(
    (page) => context.read<AppointmentRepository>().visits(page: page),
  )..refresh();

  @override
  bool get wantKeepAlive => true;

  @override
  void dispose() {
    _feed.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return ResumeRefresh(
      onResume: _feed.refreshIfStale,
      child: FeedView<VisitSummary>(
        feed: _feed,
        errorTitle: 'Could not load your visits',
        emptyTitle: 'No visits yet',
        emptyMessage:
            'After you see a doctor, the visit is listed here with the date, place and doctor.',
        itemBuilder: (context, v) =>
            VisitCard(key: Key('visit-${v.id}'), visit: v),
      ),
    );
  }
}

/// The shared list body: skeleton → list / empty / error, pull-to-refresh and an explicit "Load more".
class FeedView<T> extends StatelessWidget {
  const FeedView({
    super.key,
    required this.feed,
    required this.itemBuilder,
    required this.errorTitle,
    required this.emptyTitle,
    required this.emptyMessage,
  });

  final PagedFeed<T> feed;
  final Widget Function(BuildContext, T) itemBuilder;
  final String errorTitle;
  final String emptyTitle;
  final String emptyMessage;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: feed,
      builder: (context, _) {
        switch (feed.state) {
          case FeedState.loading:
            return const ListSkeleton();
          case FeedState.error:
            return RefreshIndicator(
              onRefresh: feed.refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                children: [
                  SizedBox(
                    height: 360,
                    child: ErrorView(
                      title: errorTitle,
                      error: feed.error!,
                      onRetry: feed.refresh,
                    ),
                  ),
                ],
              ),
            );
          case FeedState.ready:
            return RefreshIndicator(
              onRefresh: feed.refresh,
              child: feed.items.isEmpty
                  ? ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      children: [
                        SizedBox(
                          height: 360,
                          child: EmptyView(
                            title: emptyTitle,
                            message: emptyMessage,
                          ),
                        ),
                      ],
                    )
                  : ListView.separated(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.all(16),
                      itemCount: feed.items.length + 1,
                      separatorBuilder: (_, _) => const SizedBox(height: 8),
                      itemBuilder: (context, i) {
                        if (i < feed.items.length) {
                          return itemBuilder(context, feed.items[i]);
                        }
                        return _Footer(feed: feed);
                      },
                    ),
            );
        }
      },
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer({required this.feed});
  final PagedFeed<dynamic> feed;

  @override
  Widget build(BuildContext context) {
    if (feed.moreError != null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: AppButton(
          label: 'Could not load more — try again',
          secondary: true,
          onPressed: feed.loadMore,
        ),
      );
    }
    if (feed.hasMore) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: AppButton(
          key: const Key('load-more'),
          label: 'Load more',
          secondary: true,
          loading: feed.loadingMore,
          onPressed: feed.loadMore,
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Center(
        child: Text(
          '${feed.total} in total',
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ),
    );
  }
}
