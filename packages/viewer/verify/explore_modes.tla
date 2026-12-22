------------------------------ MODULE explore_modes ------------------------------
\* The selection and mode of `explore` (../src/explore/state.ts) for a diagram with any nodes at all.
\* explore-modes.tla.ts checks the function itself, over three nodes.
EXTENDS TLAPS

CONSTANTS Nodes, None
ASSUME NoneIsNoNode == None \notin Nodes

VARIABLES selected, kind, from, to
vars == <<selected, kind, from, to>>

Routing(k) == k \in {"pickStart", "pickEnd", "route"}

Init == selected = None /\ kind = "neighbours" /\ from = None /\ to = None

PickStart(id) == kind = "pickStart" /\ selected' = None /\ kind' = "pickEnd" /\ from' = id /\ to' = None
PickEnd(id) == kind = "pickEnd" /\ id # from /\ selected' = None /\ kind' = "route" /\ from' = from /\ to' = id
LeaveRoute(id) == kind = "route" /\ selected' = id /\ kind' = "neighbours" /\ from' = None /\ to' = None
SelectCard(id) == ~Routing(kind) /\ selected' = id /\ UNCHANGED <<kind, from, to>>
SelectNothing == kind \notin {"pickStart", "pickEnd"} /\ selected' = None /\ UNCHANGED <<kind, from, to>>

EndRouting == kind' = "neighbours" /\ from' = None /\ to' = None
Clear == selected' = None /\ (IF Routing(kind) THEN EndRouting ELSE UNCHANGED <<kind, from, to>>)
ToggleRoute ==
  IF Routing(kind)
  THEN EndRouting /\ UNCHANGED selected
  ELSE kind' = "pickStart" /\ selected' = None /\ from' = None /\ to' = None
ToggleTrace == ~Routing(kind) /\ kind' = (IF kind = "trace" THEN "neighbours" ELSE "trace") /\ UNCHANGED <<selected, from, to>>

Next ==
  \/ \E id \in Nodes : PickStart(id) \/ PickEnd(id) \/ LeaveRoute(id) \/ SelectCard(id)
  \/ SelectNothing \/ Clear \/ ToggleRoute \/ ToggleTrace
Spec == Init /\ [][Next]_vars

Inv ==
  /\ kind \in {"neighbours", "trace", "pickStart", "pickEnd", "route"}
  /\ selected \in Nodes \cup {None}
  /\ Routing(kind) => selected = None
  /\ kind = "pickEnd" => from \in Nodes
  /\ kind = "route" => from \in Nodes /\ to \in Nodes /\ from # to

THEOREM RoutesAreWellFormed == Spec => []Inv
<1>1. Init => Inv
  BY DEF Init, Inv, Routing
<1>2. Inv /\ [Next]_vars => Inv'
  BY DEF Inv, Next, vars, Routing, PickStart, PickEnd, LeaveRoute, SelectCard, SelectNothing, Clear, ToggleRoute, ToggleTrace, EndRouting
<1>3. QED
  BY <1>1, <1>2, PTL DEF Spec

THEOREM EscapeAlwaysGetsOut == Inv /\ Clear => selected' = None /\ ~Routing(kind')
  BY DEF Inv, Clear, EndRouting, Routing
==================================================================================
