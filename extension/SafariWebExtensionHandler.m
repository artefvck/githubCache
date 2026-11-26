#import <SafariServices/SafariServices.h>
@interface SafariWebExtensionHandler : NSObject <NSExtensionRequestHandling>
@end
@implementation SafariWebExtensionHandler
- (void)beginRequestWithExtensionContext:(NSExtensionContext *)context {}
@end
