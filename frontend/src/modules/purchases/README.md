# Purchases

The server checks enrollment before the purchase order list is loaded. `OrdersPage` uses only returned actions. `AccessPage` is a separate route for the request and review roles. It sends a warehouse and duty on request, then only the operator, action and version for a decision. The backend checks the stored scope again.

See the [access procedure](../../../../docs/purchase-order-review.md) for the disposable verification boundary, operator duties and permission restrictions.
